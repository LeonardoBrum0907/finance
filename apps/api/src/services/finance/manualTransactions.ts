import { randomUUID } from "node:crypto";
import { FINE_GRAINED_CATEGORIES } from "@finance/shared";
import { prisma } from "../../prisma.js";

/**
 * Lançamentos manuais (criados pelo MCP) e lixeira das transações.
 *
 * Cada pessoa tem uma conta "Lançamentos manuais" que não existe na Pluggy: a conexão leva
 * pluggyItemId "manual:<personId>" e a sincronização pula. As transações dela levam
 * pluggyTransactionId "manual:<uuid>".
 *
 * Lixeira: a transação ganha trashedAt e some de todas as telas (as leituras filtram
 * trashedAt: null). A manual é apagada de vez 30 dias depois; a do banco fica oculta até ser
 * restaurada, porque apagar não adianta (a sincronização da Pluggy a traria de volta).
 */

export const MANUAL_PREFIX = "manual:";
export const MANUAL_ACCOUNT_NAME = "Lançamentos manuais";
export const TRASH_RETENTION_DAYS = 30;
const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export class TransactionNotFoundError extends Error {
  constructor() {
    super("Transação não encontrada.");
  }
}

export class TransactionRuleError extends Error {}

export function isManualItemId(pluggyItemId: string): boolean {
  return pluggyItemId.startsWith(MANUAL_PREFIX);
}

export function isManualTransactionId(pluggyTransactionId: string): boolean {
  return pluggyTransactionId.startsWith(MANUAL_PREFIX);
}

/** Dia (AAAA-MM-DD) ao meio-dia UTC, como o resto do app grava datas sem hora. */
export function dateKeyToNoon(dateKey: string): Date {
  return new Date(`${dateKey}T12:00:00.000Z`);
}

/** Até quando uma transação manual na lixeira pode voltar. */
export function trashPurgeDate(trashedAt: Date): Date {
  return new Date(trashedAt.getTime() + TRASH_RETENTION_MS);
}

/**
 * Conta de lançamentos manuais da pessoa; cria na primeira vez.
 *
 * @example await ensureManualAccount(userId, personId) // "clx..."
 */
export async function ensureManualAccount(userId: string, personId: string): Promise<string> {
  const person = await prisma.person.findFirst({ where: { id: personId, userId }, select: { id: true } });
  if (!person) throw new TransactionRuleError("Pessoa não encontrada.");
  const itemId = `${MANUAL_PREFIX}${personId}`;
  const connection = await prisma.bankConnection.upsert({
    where: { pluggyItemId: itemId },
    create: { pluggyItemId: itemId, personId, connectorName: MANUAL_ACCOUNT_NAME, status: "MANUAL" },
    update: {},
  });
  const account = await prisma.account.upsert({
    where: { pluggyAccountId: itemId },
    create: {
      pluggyAccountId: itemId,
      name: MANUAL_ACCOUNT_NAME,
      type: "BANK",
      subtype: "MANUAL",
      balance: 0,
      connectionId: connection.id,
    },
    update: {},
  });
  return account.id;
}

export interface ManualTransactionInput {
  personId: string;
  /** AAAA-MM-DD */
  date: string;
  description: string;
  /** Valor positivo; kind diz se saiu ou entrou. */
  amount: number;
  kind: "saida" | "entrada";
  category?: string | null;
  notes?: string | null;
}

/**
 * Categoria de uma lista fechada (a mesma da tela). Nome desconhecido é recusado em vez de virar
 * "Outros" sem aviso.
 *
 * @example resolveCategory("mercado") // "Mercado"
 */
export function resolveCategory(category: string): string {
  const wanted = category.trim().toLocaleLowerCase("pt-BR");
  const match = FINE_GRAINED_CATEGORIES.find((name) => name.toLocaleLowerCase("pt-BR") === wanted);
  if (!match) throw new TransactionRuleError(`Categoria "${category}" não existe. Veja as aceitas em listar_categorias.`);
  return match;
}

function signedAmount(amount: number, kind: "saida" | "entrada"): number {
  const value = Math.round(Math.abs(amount) * 100) / 100;
  return kind === "saida" ? -value : value;
}

/** Cria um lançamento manual na conta manual da pessoa. Devolve o id. */
export async function createManualTransaction(userId: string, input: ManualTransactionInput): Promise<string> {
  const accountId = await ensureManualAccount(userId, input.personId);
  const category = input.category ? resolveCategory(input.category) : "Outros";
  const created = await prisma.transaction.create({
    data: {
      pluggyTransactionId: `${MANUAL_PREFIX}${randomUUID()}`,
      date: dateKeyToNoon(input.date),
      description: input.description.trim(),
      amount: signedAmount(input.amount, input.kind),
      category,
      userCategory: category,
      categorySource: "user",
      categoryConfidence: 1,
      notes: input.notes?.trim() || null,
      accountId,
    },
    select: { id: true },
  });
  return created.id;
}

export interface TransactionEdit {
  description?: string;
  date?: string;
  amount?: number;
  kind?: "saida" | "entrada";
  category?: string;
  notes?: string | null;
}

async function findUserTransaction(userId: string, id: string) {
  const tx = await prisma.transaction.findFirst({
    where: { id, account: { connection: { person: { userId } } } },
    select: { id: true, pluggyTransactionId: true, amount: true, trashedAt: true },
  });
  if (!tx) throw new TransactionNotFoundError();
  return tx;
}

/**
 * Edita uma transação. Do banco: só categoria e observação, porque a sincronização reescreve
 * descrição, valor e data. Manual: tudo.
 */
export async function editTransaction(userId: string, id: string, edit: TransactionEdit): Promise<void> {
  const tx = await findUserTransaction(userId, id);
  if (tx.trashedAt) throw new TransactionRuleError("A transação está na lixeira. Restaure antes de editar.");
  const manual = isManualTransactionId(tx.pluggyTransactionId);
  const touchesBankData =
    edit.description !== undefined || edit.date !== undefined || edit.amount !== undefined || edit.kind !== undefined;
  if (!manual && touchesBankData) {
    throw new TransactionRuleError(
      "Transação do banco: só dá para mudar categoria e observação. Descrição, valor e data vêm da sincronização.",
    );
  }
  const data: Record<string, unknown> = {};
  if (edit.description !== undefined) data.description = edit.description.trim();
  if (edit.date !== undefined) data.date = dateKeyToNoon(edit.date);
  if (edit.amount !== undefined || edit.kind !== undefined) {
    const kind = edit.kind ?? (tx.amount < 0 ? "saida" : "entrada");
    data.amount = signedAmount(edit.amount ?? tx.amount, kind);
  }
  if (edit.category !== undefined) {
    const category = resolveCategory(edit.category);
    data.userCategory = category;
    data.categorySource = "user";
    data.categoryConfidence = 1;
    if (manual) data.category = category;
  }
  if (edit.notes !== undefined) data.notes = edit.notes?.trim() || null;
  if (Object.keys(data).length === 0) throw new TransactionRuleError("Nada para mudar.");
  await prisma.transaction.update({ where: { id }, data });
}

export type TrashMode = "lixeira" | "oculta";

/** Manda para a lixeira (manual) ou oculta (do banco). */
export async function trashTransaction(userId: string, id: string, now = new Date()): Promise<TrashMode> {
  const tx = await findUserTransaction(userId, id);
  if (tx.trashedAt) throw new TransactionRuleError("A transação já está na lixeira.");
  await prisma.transaction.update({ where: { id }, data: { trashedAt: now } });
  return isManualTransactionId(tx.pluggyTransactionId) ? "lixeira" : "oculta";
}

export async function restoreTransaction(userId: string, id: string): Promise<void> {
  const tx = await findUserTransaction(userId, id);
  if (!tx.trashedAt) throw new TransactionRuleError("A transação não está na lixeira.");
  await prisma.transaction.update({ where: { id }, data: { trashedAt: null } });
}

/**
 * Apaga de vez o que passou de 30 dias na lixeira: transações manuais e compromissos.
 * Transação do banco ocultada não sai: apagar a linha faria a sincronização trazê-la de volta.
 */
export async function purgeExpiredTrash(userId: string, now = new Date()): Promise<void> {
  const limit = new Date(now.getTime() - TRASH_RETENTION_MS);
  await prisma.transaction.deleteMany({
    where: {
      trashedAt: { lt: limit },
      pluggyTransactionId: { startsWith: MANUAL_PREFIX },
      account: { connection: { person: { userId } } },
    },
  });
  await prisma.paymentCommitment.deleteMany({
    where: { userId, status: "trashed", trashedAt: { lt: limit } },
  });
}
