import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { RecurringBillDTO } from "@finance/shared";
import { FixedBillArgsError, fixedBillChanges, fixedBillSummary } from "./fixedBill.js";

const bill: RecurringBillDTO = {
  id: "rb1",
  title: "STREAMING​ EXEMPLO",
  payeeName: null,
  matchSignature: "streaming exemplo",
  category: "Assinaturas",
  expectedAmount: 39.904,
  dayOfMonth: 6,
  status: "active",
  source: "auto_detected",
  personId: "p1",
  personName: "Fulano",
  accountId: "a1",
  accountName: "Cartão Exemplo",
  lastOccurrenceDate: "2026-11-06T12:00:00.000Z",
  firstChargeDate: "2026-03-06T12:00:00.000Z",
  nickname: null,
  billKind: "subscription",
  amountEditedByUser: true,
  dayEditedByUser: false,
  nextDueDate: "2026-12-06T12:00:00.000Z",
  currentCycleStatus: "pending",
  pendingCount: 3,
  paidCount: 9,
  occurrences: [],
  createdAt: "2026-03-10T12:00:00.000Z",
  updatedAt: "2026-11-10T12:00:00.000Z",
};

describe("fixedBillSummary", () => {
  it("devolve os campos em português, datas em AAAA-MM-DD e o título limpo", () => {
    const summary = fixedBillSummary(bill);
    assert.equal(summary.titulo, "STREAMING EXEMPLO");
    assert.equal(summary.tipo, "assinatura");
    assert.equal(summary.valor, 39.9);
    assert.equal(summary.origem, "detectada no extrato");
    assert.equal(summary.desde, "2026-03-06");
    assert.equal(summary.proximoVencimento, "2026-12-06");
    assert.equal(summary.valorEditadoPeloUsuario, true);
    assert.ok(!("occurrences" in summary));
  });
});

describe("fixedBillChanges", () => {
  it("traduz só o que veio", () => {
    assert.deepEqual(fixedBillChanges({ valor: 120.005, dia: 10 }), { expectedAmount: 120.01, dayOfMonth: 10 });
    assert.deepEqual(fixedBillChanges({ tipo: "essencial", apelido: null }), { billKind: "essential", nickname: null });
    assert.deepEqual(fixedBillChanges({ tipo: null }), { billKind: null });
    assert.deepEqual(fixedBillChanges({ status: "dismissed" }), { status: "dismissed" });
    assert.deepEqual(fixedBillChanges({ voltar_a_seguir_extrato: true }), { followStatement: true });
  });

  it("recusa nada para mudar e valor junto com voltar a seguir o extrato", () => {
    assert.throws(() => fixedBillChanges({}), FixedBillArgsError);
    assert.throws(() => fixedBillChanges({ valor: 10, voltar_a_seguir_extrato: true }), FixedBillArgsError);
    assert.throws(() => fixedBillChanges({ dia: 5, voltar_a_seguir_extrato: true }), FixedBillArgsError);
  });
});
