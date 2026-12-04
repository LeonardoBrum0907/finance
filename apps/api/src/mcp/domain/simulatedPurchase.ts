import type { BillCycleCardItem, BillCycleInput } from "@finance/shared";

export const PURCHASE_METHODS = ["pix", "debito", "credito_a_vista", "credito_parcelado"] as const;
export type PurchaseMethod = (typeof PURCHASE_METHODS)[number];

export interface SimulatedPurchaseParams {
  title: string;
  /** Valor total da compra, positivo. */
  amount: number;
  method: PurchaseMethod;
  /** Só no crédito parcelado (2 ou mais). */
  installments: number;
  /** Dia da compra (AAAA-MM-DD). */
  date: string;
  cardAccountId: string | null;
  /** Fatura em que cai a compra no cartão (AAAA-MM), calculada pelo calendário do cartão. */
  firstBillMonth: string | null;
}

/** "2026-11" + 2 → "2027-01" */
export function addMonthsToBillMonth(month: string, delta: number): string {
  const [year, mon] = month.split("-").map(Number) as [number, number];
  const index = year * 12 + (mon - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** Divide em parcelas de centavos inteiros; a diferença do arredondamento vai na primeira. */
export function splitInstallments(amount: number, count: number): number[] {
  const cents = Math.round(amount * 100);
  const base = Math.floor(cents / count);
  const parts = Array.from({ length: count }, () => base);
  parts[0]! += cents - base * count;
  return parts.map((value) => value / 100);
}

/**
 * Soma a compra hipotética aos dados do ciclo sem gravar nada. Pix/débito de hoje sai do saldo;
 * com data futura vira saída prevista. No cartão, cada parcela cai numa fatura a partir da
 * fatura da compra.
 */
export function withSimulatedPurchase(input: BillCycleInput, purchase: SimulatedPurchaseParams): BillCycleInput {
  const round = (value: number) => Math.round(value * 100) / 100;
  if (purchase.method === "pix" || purchase.method === "debito") {
    if (purchase.date <= input.today) {
      return { ...input, bankBalance: round(input.bankBalance - purchase.amount) };
    }
    return {
      ...input,
      scheduledCash: [
        ...input.scheduledCash,
        { id: "simulacao", title: purchase.title, date: purchase.date, amount: round(purchase.amount) },
      ],
    };
  }
  if (!purchase.cardAccountId) throw new Error("Compra no crédito precisa do cartão.");
  const count = purchase.method === "credito_parcelado" ? purchase.installments : 1;
  const items: BillCycleCardItem[] = splitInstallments(purchase.amount, count).map((amount, idx) => ({
    id: `simulacao-${idx + 1}`,
    title: count > 1 ? `${purchase.title} ${idx + 1}/${count}` : purchase.title,
    date: purchase.date,
    amount,
    cardAccountId: purchase.cardAccountId!,
    billMonth: purchase.firstBillMonth ? addMonthsToBillMonth(purchase.firstBillMonth, idx) : null,
  }));
  return { ...input, scheduledCard: [...input.scheduledCard, ...items] };
}
