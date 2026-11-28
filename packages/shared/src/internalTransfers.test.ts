import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyIncome } from "./payday.js";
import { findInternalTransferIds, markInternalTransfers } from "./transactions.js";

function tx(
  id: string,
  day: string,
  amount: number,
  accountId: string,
  description: string,
  personId = "p1",
  category: string | null = null,
) {
  return {
    id,
    date: new Date(`${day}T12:00:00-03:00`),
    amount,
    accountId,
    accountType: "BANK",
    category,
    description,
    personId,
  };
}

describe("findInternalTransferIds", () => {
  it("pairs an outflow and an inflow of the same value between accounts of the same person", () => {
    const ids = findInternalTransferIds([
      tx("out", "2026-11-26", -300, "itau", "PIX ENVIADO"),
      tx("in", "2026-11-26", 300, "nubank", "Transferência recebida"),
      tx("other", "2026-11-26", 300, "nubank", "Transferência recebida"),
    ]);
    assert.deepEqual([...ids].sort(), ["in", "out"]);
  });

  it("keeps transfers to another person of the family", () => {
    const ids = findInternalTransferIds([
      tx("out", "2026-11-26", -300, "itau", "PIX ENVIADO", "p1"),
      tx("in", "2026-11-26", 300, "nubank-p2", "PIX RECEBIDO", "p2"),
    ]);
    assert.equal(ids.size, 0);
  });

  it("does not pair the salary with an unrelated outflow", () => {
    const ids = findInternalTransferIds([
      tx("sal", "2026-11-25", 1000, "itau", "SALARIO", "p1", "Salário"),
      tx("out", "2026-11-25", -1000, "nubank", "PIX ENVIADO"),
    ]);
    assert.equal(ids.size, 0);
  });

  it("does not pair within the same account", () => {
    const ids = findInternalTransferIds([
      tx("out", "2026-11-26", -50, "itau", "PIX ENVIADO"),
      tx("in", "2026-11-26", 50, "itau", "PIX RECEBIDO"),
    ]);
    assert.equal(ids.size, 0);
  });
});

describe("markInternalTransfers + classifyIncome", () => {
  it("keeps own-account transfers out of extra income", () => {
    const txs = markInternalTransfers([
      tx("out", "2026-11-26", -300, "itau", "PIX ENVIADO"),
      tx("in", "2026-11-26", 300, "nubank", "Transferência recebida"),
      tx("third", "2026-11-26", 80, "nubank", "PIX RECEBIDO FULANO"),
    ]);
    const income = classifyIncome(txs, { from: "2026-11-01", to: "2026-11-30" }, 25);
    assert.equal(income.extra, 80);
  });
});
