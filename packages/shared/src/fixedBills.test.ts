import { test } from "node:test";
import assert from "node:assert/strict";
import {
  daysUntilLabel,
  fixedBillDisplayName,
  fixedBillEntryState,
  fixedBillHistory,
  fixedBillNextEntry,
  fixedBillPriceChange,
  fixedBillsTotals,
} from "./fixedBills";
import type { ManagedAccountDTO, ManagedAccountEntryDTO } from "./managedAccounts";

const today = "2026-12-04";

function entry(dueDate: string, amount: number, status: ManagedAccountEntryDTO["status"]): ManagedAccountEntryDTO {
  return {
    id: `e-${dueDate}`,
    sequence: null,
    cycleKey: dueDate.slice(0, 7),
    dueDate: `${dueDate}T12:00:00.000Z`,
    amount,
    status,
    transactionId: status === "paid" ? `tx-${dueDate}` : null,
    paidAt: status === "paid" ? `${dueDate}T12:00:00.000Z` : null,
  };
}

test("cobrança passada no cartão não é atrasada: só não apareceu no extrato", () => {
  const pending = entry("2026-11-30", 160, "pending");
  assert.equal(fixedBillEntryState(pending, { paidByCard: true, today }), "not_in_statement");
  assert.equal(fixedBillEntryState(pending, { paidByCard: false, today }), "late");
  assert.equal(fixedBillEntryState(entry("2026-12-06", 20, "pending"), { paidByCard: true, today }), "upcoming");
  assert.equal(fixedBillEntryState(entry("2026-11-06", 20, "paid"), { paidByCard: true, today }), "paid");
});

test("apelido aparece no lugar do nome do extrato", () => {
  assert.equal(fixedBillDisplayName({ title: "EMPRESA FICTICIA FUNDO DE INVESTIMENTO", nickname: "Fictícia" }), "Fictícia");
  assert.equal(fixedBillDisplayName({ title: "Streaming Xyz", nickname: "  " }), "Streaming Xyz");
  assert.equal(fixedBillDisplayName({ title: "Streaming Xyz", nickname: null }), "Streaming Xyz");
});

test("próximo vencimento: atrasada recente vem antes, pendência esquecida fica de fora", () => {
  const entries = [
    entry("2026-09-10", 50, "pending"),
    entry("2026-11-30", 50, "pending"),
    entry("2026-12-30", 50, "pending"),
  ];
  assert.equal(fixedBillNextEntry(entries, today)?.dueDate.slice(0, 10), "2026-11-30");
  assert.equal(fixedBillNextEntry(entries.slice(0, 1), today), null);
});

test("histórico tem um valor por mês, com buraco quando não houve cobrança", () => {
  const history = fixedBillHistory(
    [entry("2026-08-06", 19.9, "paid"), entry("2026-10-06", 24.9, "paid"), entry("2026-12-06", 24.9, "pending")],
    today,
    6,
  );
  assert.deepEqual(
    history.map((m) => [m.monthKey, m.amount]),
    [
      ["2026-07", null],
      ["2026-08", 19.9],
      ["2026-09", null],
      ["2026-10", 24.9],
      ["2026-11", null],
      ["2026-12", 24.9],
    ],
  );
  assert.equal(history[5]!.status, "pending");
});

test("reajuste: acha o último aumento que continua valendo", () => {
  const change = fixedBillPriceChange([
    entry("2026-08-06", 19.9, "paid"),
    entry("2026-09-06", 19.9, "paid"),
    entry("2026-10-06", 24.9, "paid"),
    entry("2026-11-06", 24.9, "paid"),
    entry("2026-12-06", 24.9, "pending"),
  ]);
  assert.deepEqual(change, { from: 19.9, to: 24.9, monthKey: "2026-10", ratio: 0.2513 });
});

test("reajuste: centavos de variação e cobrança avulsa não contam", () => {
  assert.equal(
    fixedBillPriceChange([entry("2026-10-06", 30, "paid"), entry("2026-11-06", 30.2, "paid")]),
    null,
  );
  assert.equal(
    fixedBillPriceChange([
      entry("2026-09-06", 30, "paid"),
      entry("2026-10-06", 45, "paid"),
      entry("2026-11-06", 30, "paid"),
    ]),
    null,
  );
});

test("totais somam só contas fixas ligadas", () => {
  const base = { kind: "fixed_recurring", status: "active", expectedAmount: 10 } as ManagedAccountDTO;
  const totals = fixedBillsTotals([
    base,
    { ...base, expectedAmount: 15.5 },
    { ...base, status: "inactive" },
    { ...base, kind: "installment_plan" },
  ]);
  assert.deepEqual(totals, { count: 2, monthly: 25.5, yearly: 306 });
});

test("contagem de dias em português", () => {
  assert.equal(daysUntilLabel(0), "hoje");
  assert.equal(daysUntilLabel(1), "amanhã");
  assert.equal(daysUntilLabel(7), "em 7 dias");
  assert.equal(daysUntilLabel(-4), "há 4 dias");
});
