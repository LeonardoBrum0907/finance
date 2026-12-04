import type { BillCyclesResult } from "./billCycle.js";
import { billCycleKeyForPayment } from "./billCycle.js";
import { daysBetweenDateKeys } from "./creditBill.js";
import type { ManagedAccountDTO, ManagedAccountEntryDTO, ManagedEntryStatus } from "./managedAccounts.js";

/**
 * Regras da lista de contas fixas em Compromissos (layout "Lista com resumo", aprovado
 * pelo Léo em 04/12/2026): status de cada mês, histórico, reajuste e totais.
 */

/** Situação de uma cobrança mensal da conta fixa. */
export type FixedBillEntryState = "paid" | "skipped" | "upcoming" | "late" | "not_in_statement";

/** Cobrança pendente mais velha que isso não conta como "próximo vencimento". */
const STALE_PENDING_DAYS = 35;

/** Reajuste só conta a partir de 1% e R$ 0,50, para não marcar centavos de IOF. */
const PRICE_CHANGE_MIN_RATIO = 0.01;
const PRICE_CHANGE_MIN_AMOUNT = 0.5;

type EntryLike = Pick<ManagedAccountEntryDTO, "dueDate" | "amount" | "status"> &
  Partial<Pick<ManagedAccountEntryDTO, "cycleKey" | "transactionId" | "paidAt" | "id">>;

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function entryMonthKey(entry: EntryLike): string {
  return entry.cycleKey ?? entry.dueDate.slice(0, 7);
}

function byDueDate<T extends EntryLike>(a: T, b: T): number {
  return a.dueDate.localeCompare(b.dueDate);
}

/**
 * Situação da cobrança. No cartão, uma cobrança que passou da data e não está no extrato
 * quase sempre só não foi lançada ainda (ou a Pluggy não trouxe); "atrasada" fica para
 * débito, Pix e boleto, onde a conta vence de verdade naquele dia.
 *
 * @example fixedBillEntryState({ status: "pending", dueDate: "2026-11-30", amount: 160 }, { paidByCard: true, today: "2026-12-04" }) // "not_in_statement"
 */
export function fixedBillEntryState(
  entry: Pick<EntryLike, "status" | "dueDate">,
  options: { paidByCard: boolean; today: string },
): FixedBillEntryState {
  if (entry.status === "paid") return "paid";
  if (entry.status === "skipped") return "skipped";
  if (entry.dueDate.slice(0, 10) >= options.today) return "upcoming";
  return options.paidByCard ? "not_in_statement" : "late";
}

export function fixedBillEntryStateLabel(state: FixedBillEntryState): string {
  switch (state) {
    case "paid":
      return "Paga";
    case "skipped":
      return "Ignorada";
    case "upcoming":
      return "A vencer";
    case "late":
      return "Atrasada";
    case "not_in_statement":
      return "Não apareceu no extrato";
  }
}

/** Nome para mostrar: o apelido, se houver; senão o título vindo do extrato. */
export function fixedBillDisplayName(account: Pick<ManagedAccountDTO, "nickname" | "title">): string {
  return account.nickname?.trim() || account.title;
}

/**
 * Próxima cobrança a acompanhar: a pendente mais antiga ainda recente (uma atrasada
 * aparece antes da de amanhã); pendências esquecidas há mais de um mês ficam de fora.
 */
export function fixedBillNextEntry<T extends EntryLike>(entries: readonly T[], today: string): T | null {
  const pending = entries
    .filter((entry) => entry.status === "pending")
    .filter((entry) => daysBetweenDateKeys(entry.dueDate.slice(0, 10), today) <= STALE_PENDING_DAYS)
    .sort(byDueDate);
  return pending[0] ?? null;
}

/** Dias até a data (negativo se já passou). */
export function daysUntil(dateKey: string, today: string): number {
  return daysBetweenDateKeys(today, dateKey.slice(0, 10));
}

/** "hoje", "amanhã", "em 5 dias", "há 3 dias". */
export function daysUntilLabel(days: number): string {
  if (days === 0) return "hoje";
  if (days === 1) return "amanhã";
  if (days === -1) return "ontem";
  if (days > 1) return `em ${days} dias`;
  return `há ${-days} dias`;
}

export interface FixedBillMonth {
  /** AAAA-MM. */
  monthKey: string;
  /** Valor pago no mês; previsto, se ainda pendente; null se não houve cobrança. */
  amount: number | null;
  status: ManagedEntryStatus | null;
}

function addMonths(monthKey: string, delta: number): string {
  const [year, month] = monthKey.split("-").map(Number) as [number, number];
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}

/**
 * Os últimos meses até o atual, um valor por mês, para o mini histórico da linha.
 *
 * @example fixedBillHistory(entries, "2026-12-04", 6).map((m) => m.monthKey) // ["2026-07", ..., "2026-12"]
 */
export function fixedBillHistory(entries: readonly EntryLike[], today: string, months = 6): FixedBillMonth[] {
  const current = today.slice(0, 7);
  const byMonth = new Map<string, EntryLike>();
  for (const entry of entries) {
    const key = entryMonthKey(entry);
    const existing = byMonth.get(key);
    // Paga ganha da pendente no mesmo mês.
    if (!existing || (existing.status !== "paid" && entry.status === "paid")) byMonth.set(key, entry);
  }
  const result: FixedBillMonth[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const monthKey = addMonths(current, -i);
    const entry = byMonth.get(monthKey);
    if (!entry || entry.status === "skipped") {
      result.push({ monthKey, amount: null, status: entry?.status ?? null });
      continue;
    }
    result.push({ monthKey, amount: round(entry.amount), status: entry.status });
  }
  return result;
}

export interface FixedBillPriceChange {
  from: number;
  to: number;
  /** Mês (AAAA-MM) da primeira cobrança com o valor novo. */
  monthKey: string;
  /** Aumento em fração (0,25 = 25%). */
  ratio: number;
}

/**
 * Último reajuste para cima entre as cobranças pagas, se o valor novo continua valendo.
 *
 * @example fixedBillPriceChange([{ dueDate: "2026-09-06", amount: 19.9, status: "paid" }, { dueDate: "2026-10-06", amount: 24.9, status: "paid" }]) // { from: 19.9, to: 24.9, monthKey: "2026-10", ratio: 0.2513 }
 */
export function fixedBillPriceChange(entries: readonly EntryLike[]): FixedBillPriceChange | null {
  const paid = entries.filter((entry) => entry.status === "paid").sort(byDueDate).slice(-7);
  if (paid.length < 2) return null;
  const last = paid[paid.length - 1]!.amount;
  for (let i = paid.length - 1; i > 0; i--) {
    const before = paid[i - 1]!.amount;
    const after = paid[i]!.amount;
    const diff = after - before;
    if (diff < PRICE_CHANGE_MIN_AMOUNT || diff < before * PRICE_CHANGE_MIN_RATIO) continue;
    // Voltou ao valor antigo: foi uma cobrança avulsa, não reajuste.
    if (last < after * (1 - PRICE_CHANGE_MIN_RATIO)) return null;
    return {
      from: round(before),
      to: round(after),
      monthKey: entryMonthKey(paid[i]!),
      ratio: Math.round((diff / before) * 10_000) / 10_000,
    };
  }
  return null;
}

/** Última cobrança paga (a que tem transação ligada, para abrir o detalhe). */
export function fixedBillLastCharge<T extends EntryLike>(entries: readonly T[]): T | null {
  const paid = entries.filter((entry) => entry.status === "paid").sort(byDueDate);
  return paid[paid.length - 1] ?? null;
}

/** Soma das cobranças pagas registradas no app. */
export function fixedBillPaidTotal(entries: readonly EntryLike[]): { total: number; count: number } {
  const paid = entries.filter((entry) => entry.status === "paid");
  return { total: round(paid.reduce((sum, entry) => sum + entry.amount, 0)), count: paid.length };
}

export interface FixedBillsTotals {
  count: number;
  monthly: number;
  yearly: number;
}

/** Total das contas fixas ligadas, por mês e por ano (se nada mudar). */
export function fixedBillsTotals(accounts: readonly ManagedAccountDTO[]): FixedBillsTotals {
  const active = accounts.filter((account) => account.kind === "fixed_recurring" && account.status === "active");
  const monthly = round(active.reduce((sum, account) => sum + account.expectedAmount, 0));
  return { count: active.length, monthly, yearly: round(monthly * 12) };
}

/** Cobrança da conta que cai no ciclo da fatura escolhido. */
export function fixedBillEntryInCycle<T extends ManagedAccountEntryDTO>(
  account: Pick<ManagedAccountDTO, "bankAccountId" | "kind"> & { entries: readonly T[] },
  result: Pick<BillCyclesResult, "cycles" | "cards">,
  cycleKey: string,
): T | null {
  return (
    account.entries.find((entry) => {
      const date = entry.dueDate.slice(0, 10);
      const key = billCycleKeyForPayment(result, {
        date,
        cardAccountId: account.bankAccountId,
        // Parcelas do cartão já vencem com a fatura.
        billMonth: account.kind === "installment_plan" ? date.slice(0, 7) : null,
      });
      return key === cycleKey;
    }) ?? null
  );
}

export interface FixedBillsCycleProgress {
  paid: number;
  pending: number;
  total: number;
  /** Fração já paga (0 a 1). */
  paidRatio: number;
}

/** Quanto das contas fixas ligadas já foi pago e quanto falta no ciclo da fatura. */
export function fixedBillsCycleProgress(
  accounts: readonly ManagedAccountDTO[],
  result: Pick<BillCyclesResult, "cycles" | "cards">,
  cycleKey: string,
): FixedBillsCycleProgress {
  let paid = 0;
  let pending = 0;
  for (const account of accounts) {
    if (account.kind !== "fixed_recurring" || account.status !== "active") continue;
    const entry = fixedBillEntryInCycle(account, result, cycleKey);
    if (!entry) continue;
    if (entry.status === "paid") paid += entry.amount;
    else if (entry.status === "pending") pending += entry.amount;
  }
  const total = round(paid + pending);
  return { paid: round(paid), pending: round(pending), total, paidRatio: total > 0 ? paid / total : 0 };
}
