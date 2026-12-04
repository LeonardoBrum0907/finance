import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { BillCycleInput } from "@finance/shared";
import { issueConfirmation, verifyConfirmation } from "./confirmationCode.js";
import { externalText } from "./externalText.js";
import { LoginAttempts } from "./loginAttempts.js";
import { addMonthsToBillMonth, splitInstallments, withSimulatedPurchase } from "./simulatedPurchase.js";
import { grantedScopes, SCOPE_READ, SCOPE_WRITE } from "../oauth/provider.js";

const SECRET = "segredo-de-teste";
const target = { userId: "u1", tool: "excluir_transacao", targetId: "t1" };

describe("confirmation code", () => {
  it("vale para o mesmo usuário, ferramenta e item dentro de 5 minutos", () => {
    const now = Date.UTC(2026, 11, 4, 12);
    const { code, expiresAt } = issueConfirmation(SECRET, target, now);
    assert.equal(expiresAt.getTime(), now + 5 * 60 * 1000);
    assert.ok(verifyConfirmation(SECRET, code, target, now + 60_000));
  });

  it("não vale vencido, para outro item, outra ferramenta ou outro usuário", () => {
    const now = Date.UTC(2026, 11, 4, 12);
    const { code } = issueConfirmation(SECRET, target, now);
    assert.equal(verifyConfirmation(SECRET, code, target, now + 6 * 60 * 1000), null);
    assert.equal(verifyConfirmation(SECRET, code, { ...target, targetId: "t2" }, now), null);
    assert.equal(verifyConfirmation(SECRET, code, { ...target, tool: "excluir_compromisso" }, now), null);
    assert.equal(verifyConfirmation(SECRET, code, { ...target, userId: "u2" }, now), null);
    assert.equal(verifyConfirmation("outro-segredo", code, target, now), null);
    assert.equal(verifyConfirmation(SECRET, "lixo", target, now), null);
  });

  it("cada código tem id próprio, para não servir duas vezes", () => {
    const now = Date.UTC(2026, 11, 4, 12);
    const a = verifyConfirmation(SECRET, issueConfirmation(SECRET, target, now).code, target, now);
    const b = verifyConfirmation(SECRET, issueConfirmation(SECRET, target, now).code, target, now);
    assert.ok(a && b && a !== b);
  });
});

describe("externalText", () => {
  it("tira caracteres invisíveis e de controle e junta espaços", () => {
    assert.equal(externalText("PIX RECEBIDO​‮  FULANO\n\tDE TAL"), "PIX RECEBIDO FULANO DE TAL");
  });

  it("corta textos longos", () => {
    const value = externalText("A".repeat(500))!;
    assert.equal(value.length, 200);
    assert.ok(value.endsWith("…"));
  });

  it("mantém null", () => {
    assert.equal(externalText(null), null);
  });
});

describe("LoginAttempts", () => {
  it("trava a chave depois de 5 erros por 15 minutos", () => {
    const attempts = new LoginAttempts();
    const now = 1_000_000;
    for (let i = 0; i < 4; i++) attempts.fail("email:a@b.c", now);
    assert.equal(attempts.lockedFor("email:a@b.c", now), 0);
    attempts.fail("email:a@b.c", now);
    assert.equal(attempts.lockedFor("email:a@b.c", now), 15 * 60 * 1000);
    assert.equal(attempts.lockedFor("ip:1.2.3.4", now), 0);
    assert.equal(attempts.lockedFor("email:a@b.c", now + 15 * 60 * 1000), 0);
  });

  it("acerto zera a contagem", () => {
    const attempts = new LoginAttempts();
    for (let i = 0; i < 4; i++) attempts.fail("ip:x", 0);
    attempts.succeed("ip:x");
    attempts.fail("ip:x", 0);
    assert.equal(attempts.lockedFor("ip:x", 0), 0);
  });
});

describe("grantedScopes", () => {
  it("escrita só com a caixa marcada e se o app pediu (ou não pediu nada)", () => {
    assert.deepEqual(grantedScopes(undefined, false), [SCOPE_READ]);
    assert.deepEqual(grantedScopes(undefined, true), [SCOPE_READ, SCOPE_WRITE]);
    assert.deepEqual(grantedScopes([SCOPE_READ], true), [SCOPE_READ]);
    assert.deepEqual(grantedScopes([SCOPE_READ, SCOPE_WRITE], false), [SCOPE_READ]);
  });
});

describe("simulated purchase", () => {
  const input: BillCycleInput = {
    today: "2026-12-04",
    bankBalance: 1000,
    paydayDay: 25,
    expectedSalary: 3000,
    salaryReceivedDates: [],
    cards: [],
    checkingPayments: [],
    scheduledCash: [],
    scheduledCard: [],
  };

  it("soma meses à fatura", () => {
    assert.equal(addMonthsToBillMonth("2026-11", 2), "2027-01");
    assert.equal(addMonthsToBillMonth("2026-12", 0), "2026-12");
  });

  it("divide em centavos e põe a sobra na primeira parcela", () => {
    assert.deepEqual(splitInstallments(100, 3), [33.34, 33.33, 33.33]);
  });

  it("pix de hoje sai do saldo, com data futura vira saída prevista", () => {
    const base = { title: "Geladeira", amount: 200, installments: 1, cardAccountId: null, firstBillMonth: null };
    assert.equal(withSimulatedPurchase(input, { ...base, method: "pix", date: "2026-12-04" }).bankBalance, 800);
    const later = withSimulatedPurchase(input, { ...base, method: "debito", date: "2026-12-20" });
    assert.equal(later.bankBalance, 1000);
    assert.deepEqual(later.scheduledCash, [{ id: "simulacao", title: "Geladeira", date: "2026-12-20", amount: 200 }]);
  });

  it("parcelado no cartão cai uma parcela por fatura a partir da fatura da compra", () => {
    const result = withSimulatedPurchase(input, {
      title: "TV",
      amount: 300,
      method: "credito_parcelado",
      installments: 3,
      date: "2026-12-04",
      cardAccountId: "cartao",
      firstBillMonth: "2026-12",
    });
    assert.deepEqual(
      result.scheduledCard.map((item) => [item.billMonth, item.amount, item.title]),
      [
        ["2026-12", 100, "TV 1/3"],
        ["2027-01", 100, "TV 2/3"],
        ["2027-02", 100, "TV 3/3"],
      ],
    );
    assert.equal(input.scheduledCard.length, 0);
  });
});
