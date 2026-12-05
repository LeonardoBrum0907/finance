import type { RecurringBillDTO, RecurringBillKind, RecurringBillStatus, UpdateRecurringBillInput } from "@finance/shared";
import { externalText } from "./externalText.js";

/** Tipo da conta fixa como a IA escreve. */
export const FIXED_BILL_KINDS = { assinatura: "subscription", essencial: "essential" } as const satisfies Record<string, RecurringBillKind>;
export type FixedBillKindArg = keyof typeof FIXED_BILL_KINDS;

const KIND_LABEL: Record<RecurringBillKind, FixedBillKindArg> = { subscription: "assinatura", essential: "essencial" };

export class FixedBillArgsError extends Error {}

/**
 * Conta fixa como as ferramentas do MCP devolvem: sem as ocorrências e com os textos do extrato marcados como dado.
 * @example fixedBillSummary(bill) // { id, titulo: "ANTHROPIC CLAUDE", valor: 116.5, dia: 6, status: "active", ... }
 */
export function fixedBillSummary(bill: RecurringBillDTO) {
  return {
    id: bill.id,
    titulo: externalText(bill.title),
    apelido: externalText(bill.nickname),
    tipo: bill.billKind ? KIND_LABEL[bill.billKind] : null,
    categoria: bill.category,
    favorecido: externalText(bill.payeeName),
    valor: Math.round(bill.expectedAmount * 100) / 100,
    dia: bill.dayOfMonth,
    status: bill.status,
    origem: bill.source === "auto_detected" ? "detectada no extrato" : "marcada pelo usuário",
    valorEditadoPeloUsuario: bill.amountEditedByUser,
    diaEditadoPeloUsuario: bill.dayEditedByUser,
    conta: bill.accountName,
    pessoa: bill.personName,
    desde: bill.firstChargeDate?.slice(0, 10) ?? null,
    ultimaCobranca: bill.lastOccurrenceDate?.slice(0, 10) ?? null,
    proximoVencimento: bill.nextDueDate?.slice(0, 10) ?? null,
    cobrancasPagas: bill.paidCount,
  };
}

export interface EditFixedBillArgs {
  titulo?: string;
  apelido?: string | null;
  tipo?: FixedBillKindArg | null;
  categoria?: string | null;
  favorecido?: string | null;
  valor?: number;
  dia?: number;
  status?: RecurringBillStatus;
  voltar_a_seguir_extrato?: boolean;
}

/**
 * Traduz os argumentos de editar_conta_fixa para a mudança do serviço da tela.
 * @example fixedBillChanges({ valor: 120 }) // { expectedAmount: 120 }
 */
export function fixedBillChanges(args: EditFixedBillArgs): UpdateRecurringBillInput {
  const follow = args.voltar_a_seguir_extrato === true;
  if (follow && (args.valor !== undefined || args.dia !== undefined)) {
    throw new FixedBillArgsError("Use valor/dia ou voltar_a_seguir_extrato, não os dois.");
  }
  const changes: UpdateRecurringBillInput = {
    ...(args.titulo !== undefined ? { title: args.titulo } : {}),
    ...(args.apelido !== undefined ? { nickname: args.apelido } : {}),
    ...(args.tipo !== undefined ? { billKind: args.tipo === null ? null : FIXED_BILL_KINDS[args.tipo] } : {}),
    ...(args.categoria !== undefined ? { category: args.categoria } : {}),
    ...(args.favorecido !== undefined ? { payeeName: args.favorecido } : {}),
    ...(args.valor !== undefined ? { expectedAmount: Math.round(args.valor * 100) / 100 } : {}),
    ...(args.dia !== undefined ? { dayOfMonth: args.dia } : {}),
    ...(args.status !== undefined ? { status: args.status } : {}),
    ...(follow ? { followStatement: true as const } : {}),
  };
  if (Object.keys(changes).length === 0) throw new FixedBillArgsError("Nada para mudar.");
  return changes;
}
