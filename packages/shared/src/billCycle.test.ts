import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { billCycleKeyForPayment, buildBillCycles, closingBankBalance, type BillCycleInput } from "./billCycle.js";

function input(overrides: Partial<BillCycleInput> = {}): BillCycleInput {
  return {
    today: "2026-11-17",
    bankBalance: 500,
    paydayDay: 25,
    expectedSalary: 3000,
    salaryReceivedDates: ["2026-10-24"],
    cards: [
      {
        accountId: "cartao",
        accountName: "Cartão Exemplo",
        billDueDay: 28,
        billCloseDay: 21,
        balanceDueDate: null,
        balanceCloseDate: null,
        creditBrand: null,
        statements: [{ dueDate: "2026-10-28", closingDate: "2026-10-21", totalAmount: 2000 }],
        charges: [
          { date: "2026-10-30", amount: 1000, billMonth: "2026-11" },
          { date: "2026-11-10", amount: 1500, billMonth: "2026-11" },
          { date: "2026-12-11", amount: 100, billMonth: "2026-12" },
        ],
      },
    ],
    checkingPayments: [
      { date: "2026-10-28", amount: -2000, category: "Pagamento de fatura", accountType: "BANK" },
    ],
    scheduledCash: [{ id: "luz", title: "Luz", date: "2026-11-20", amount: 200 }],
    scheduledCard: [{ id: "streaming", title: "Streaming", date: "2026-11-19", amount: 50, cardAccountId: "cartao" }],
    ...overrides,
  };
}

describe("buildBillCycles", () => {
  it("o ciclo atual é a fatura aberta e mostra quanto ainda dá para gastar", () => {
    const result = buildBillCycles(input())!;
    assert.equal(result.currentCycleKey, "2026-11");
    const current = result.cycles.find((c) => c.cycleKey === "2026-11")!;
    assert.equal(current.status, "open");
    assert.equal(current.purchaseFrom, "2026-10-22");
    assert.equal(current.purchaseTo, "2026-11-21");
    assert.equal(current.dueDate, "2026-11-28");
    // Fatura: 1000 + 1500 lançados + 50 previstos.
    assert.equal(current.billTotal, 2550);
    // Dinheiro: 500 em conta + 3000 de salário (25/11) − 200 de luz.
    assert.equal(current.money!.salary, 3000);
    assert.equal(current.money!.salaryDate, "2026-11-25");
    assert.equal(current.money!.available, 3300);
    assert.equal(current.money!.leftover, 750);
  });

  it("a sobra de um ciclo é o ponto de partida do seguinte", () => {
    const result = buildBillCycles(input())!;
    const next = result.cycles.find((c) => c.cycleKey === "2026-12")!;
    assert.equal(next.status, "future");
    assert.equal(next.money!.startingBalance, 750);
    assert.equal(next.money!.salary, 3000);
    assert.equal(next.billTotal, 100);
    assert.equal(next.money!.leftover, 3650);
  });

  it("fatura já vencida aparece como paga, sem conta de dinheiro", () => {
    const result = buildBillCycles(input())!;
    const october = result.cycles.find((c) => c.cycleKey === "2026-10")!;
    assert.equal(october.status, "paid");
    assert.equal(october.billTotal, 2000);
    assert.equal(october.money, null);
  });

  it("avisa quando o salário cai depois do vencimento", () => {
    const result = buildBillCycles(input({ paydayDay: 30 }))!;
    const current = result.cycles.find((c) => c.cycleKey === "2026-11")!;
    assert.equal(current.money!.salary, 0);
    assert.equal(current.money!.salaryAfterDue, "2026-11-30");
  });

  it("diz em que fatura cai cada saída", () => {
    const result = buildBillCycles(input())!;
    // Cobrança no cartão em 19/11 cai na fatura de novembro; em 25/11, na de dezembro.
    assert.equal(billCycleKeyForPayment(result, { date: "2026-11-19", cardAccountId: "cartao" }), "2026-11");
    assert.equal(billCycleKeyForPayment(result, { date: "2026-11-25", cardAccountId: "cartao" }), "2026-12");
    // Parcela do cartão já sabe a fatura.
    assert.equal(
      billCycleKeyForPayment(result, { date: "2026-12-28", cardAccountId: "cartao", billMonth: "2026-12" }),
      "2026-12",
    );
    // Pix em 23/11 sai do dinheiro que paga a fatura de 28/11.
    assert.equal(billCycleKeyForPayment(result, { date: "2026-11-23" }), "2026-11");
    assert.equal(billCycleKeyForPayment(result, { date: "2026-11-29" }), "2026-12");
  });

  it("o ciclo vai do pagamento da fatura anterior até o vencimento previsto e conta o salário", () => {
    const result = buildBillCycles(input({ today: "2026-11-24" }))!;
    assert.equal(result.openCycleKey, "2026-11");
    const november = result.cycles.find((c) => c.cycleKey === "2026-11")!;
    assert.equal(november.status, "closed");
    assert.equal(november.paidOn, null);
    assert.equal(november.periodFrom, "2026-10-29");
    assert.equal(november.periodTo, "2026-11-28");
    assert.equal(november.money!.salaryDate, "2026-11-25");
  });

  it("fecha o ciclo no dia em que a fatura é paga, mesmo antes do vencimento", () => {
    const base = input({ today: "2026-11-27" });
    base.cards[0]!.payments = [{ date: "2026-11-26", amount: 2550 }];
    const result = buildBillCycles(base)!;
    const november = result.cycles.find((c) => c.cycleKey === "2026-11")!;
    assert.equal(november.status, "paid");
    assert.equal(november.paidOn, "2026-11-26");
    assert.equal(november.paidSource, "card");
    assert.equal(november.periodTo, "2026-11-26");
    const december = result.cycles.find((c) => c.cycleKey === "2026-12")!;
    assert.equal(december.periodFrom, "2026-11-27");
    assert.equal(result.openCycleKey, "2026-12");
  });

  it("fatura vencida e não paga segue aberta até hoje", () => {
    const result = buildBillCycles(input({ today: "2026-11-30" }))!;
    const november = result.cycles.find((c) => c.cycleKey === "2026-11")!;
    assert.equal(november.status, "closed");
    assert.equal(november.periodTo, "2026-11-30");
    assert.equal(result.openCycleKey, "2026-11");
  });

  it("aceita a fatura marcada como paga à mão", () => {
    const result = buildBillCycles(
      input({
        today: "2026-11-24",
        manualPaidBills: [{ accountId: "cartao", billMonth: "2026-11", paidOn: "2026-11-24" }],
      }),
    )!;
    const november = result.cycles.find((c) => c.cycleKey === "2026-11")!;
    assert.equal(november.paidOn, "2026-11-24");
    assert.equal(november.paidSource, "manual");
    assert.equal(november.money, null);
    // O salário de 25/11 cai depois do pagamento: vai para o ciclo de dezembro.
    const december = result.cycles.find((c) => c.cycleKey === "2026-12")!;
    assert.equal(december.money!.salaryDate, "2026-11-25");
  });
});


describe("sobra em conta dos ciclos pagos", () => {
  const movements = {
    checkingPayments: [
      { date: "2026-10-28", amount: -2000, category: "Pagamento de fatura", accountType: "BANK" },
      { date: "2026-10-30", amount: -120, accountType: "BANK" },
      { date: "2026-11-05", amount: 80, accountType: "BANK" },
      { date: "2026-11-10", amount: -60, accountType: "BANK" },
      // Fora da conta: cartão, investimento e lançamento futuro.
      { date: "2026-11-02", amount: 999, accountType: "CREDIT" },
      { date: "2026-11-03", amount: -999, accountType: "INVESTMENT" },
      { date: "2026-11-25", amount: 3000, accountType: "BANK" },
    ],
  };

  it("desfaz o que entrou e saiu depois do fim do ciclo", () => {
    const bank = closingBankBalance({ today: "2026-11-17", bankBalance: 500, ...movements }, "2026-10-28");
    assert.deepEqual(bank, {
      date: "2026-10-28",
      balance: 600,
      todayBalance: 500,
      inflowsAfter: 80,
      outflowsAfter: 180,
    });
  });

  it("aparece só nos ciclos pagos", () => {
    const result = buildBillCycles(input(movements))!;
    const october = result.cycles.find((c) => c.cycleKey === "2026-10")!;
    assert.equal(october.closingBank?.date, october.periodTo);
    assert.equal(october.closingBank?.balance, 600);
    assert.equal(result.cycles.find((c) => c.cycleKey === "2026-11")!.closingBank, null);
  });
});
