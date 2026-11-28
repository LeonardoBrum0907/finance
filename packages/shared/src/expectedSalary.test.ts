import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  findThirteenthSalaryIndexes,
  isThirteenthSalary,
  markThirteenthSalaries,
  resolveExpectedSalary,
} from "./expectedSalary.js";

describe("resolveExpectedSalary", () => {
  const october = [
    { date: "2026-10-25", amount: 2000 },
    { date: "2026-10-25", amount: 700 },
  ];

  it("sums the entries of the last payment", () => {
    assert.deepEqual(resolveExpectedSalary(october, "2026-11-10"), {
      amount: 2700,
      receivedDates: ["2026-10-25", "2026-10-25"],
    });
  });

  it("does not count a salary dated in the future as received", () => {
    const withNovember = [...october, { date: "2026-11-25", amount: 2000 }, { date: "2026-11-25", amount: 700 }];
    const result = resolveExpectedSalary(withNovember, "2026-11-24");
    assert.equal(result.amount, 2700);
    assert.equal(result.receivedDates.includes("2026-11-25"), false);
  });

  it("returns zero without any salary", () => {
    assert.deepEqual(resolveExpectedSalary([], "2026-11-24"), { amount: 0, receivedDates: [] });
  });
});

describe("13º salário", () => {
  it("recognizes common bank descriptions", () => {
    for (const d of ["PAGTO 13O SALARIO", "13º Salário 1ª parcela", "ADIANT 13", "Décimo terceiro", "SALARIO 13", "13 SAL"]) {
      assert.equal(isThirteenthSalary(d), true, d);
    }
    for (const d of ["SALARIO", "PIX RECEBIDO 13/11", "REMUNERACAO", "Mercado 13"]) {
      assert.equal(isThirteenthSalary(d), false, d);
    }
  });

  it("leaves the 13º out of the expected salary", () => {
    const result = resolveExpectedSalary(
      [
        { date: "2026-11-25", amount: 1000, description: "SALARIO" },
        { date: "2026-11-25", amount: 500, description: "PAGTO 13O SALARIO" },
      ],
      "2026-11-27",
    );
    assert.deepEqual(result, { amount: 1000, receivedDates: ["2026-11-25"] });
  });
});

describe("13º lançado como salário", () => {
  const history = [
    { date: "2026-07-24", amount: 2050, description: "SALARIO EMPRESA" },
    { date: "2026-08-25", amount: 2100, description: "SALARIO EMPRESA" },
    { date: "2026-09-25", amount: 2000, description: "SALARIO EMPRESA" },
    { date: "2026-10-23", amount: 2080, description: "SALARIO EMPRESA" },
  ];

  it("finds the extra entry paid with the November salary", () => {
    const entries = [
      ...history,
      { date: "2026-11-25", amount: 2000, description: "SALARIO EMPRESA" },
      { date: "2026-11-25", amount: 900, description: "SALARIO EMPRESA" },
    ];
    assert.deepEqual([...findThirteenthSalaryIndexes(entries)], [5]);
    assert.equal(resolveExpectedSalary(entries, "2026-11-28").amount, 2000);
  });

  it("finds a small payment alone in December", () => {
    const entries = [...history, { date: "2026-12-18", amount: 800, description: "SALARIO EMPRESA" }];
    assert.deepEqual([...findThirteenthSalaryIndexes(entries)], [4]);
    assert.equal(resolveExpectedSalary(entries, "2026-12-20").amount, 2080);
  });

  it("keeps a raise as salary", () => {
    const entries = [...history, { date: "2026-11-25", amount: 2350, description: "SALARIO EMPRESA" }];
    assert.equal(findThirteenthSalaryIndexes(entries).size, 0);
  });

  it("keeps two entries that make up the usual salary", () => {
    const entries = [
      ...history,
      { date: "2026-11-25", amount: 1500, description: "SALARIO EMPRESA" },
      { date: "2026-11-25", amount: 550, description: "SALARIO EMPRESA" },
    ];
    assert.equal(findThirteenthSalaryIndexes(entries).size, 0);
  });

  it("does nothing outside November and December or without history", () => {
    const october = [
      ...history.slice(0, 3),
      { date: "2026-10-23", amount: 2000, description: "SALARIO EMPRESA" },
      { date: "2026-10-23", amount: 900, description: "SALARIO EMPRESA" },
    ];
    assert.equal(findThirteenthSalaryIndexes(october).size, 0);
    const noHistory = [
      { date: "2026-11-25", amount: 2000, description: "SALARIO EMPRESA" },
      { date: "2026-11-25", amount: 900, description: "SALARIO EMPRESA" },
    ];
    assert.equal(findThirteenthSalaryIndexes(noHistory).size, 0);
  });

  it("moves the 13º out of the Salário category", () => {
    const txs = [...history, { date: "2026-11-25", amount: 2000 }, { date: "2026-11-25", amount: 900 }].map(
      (entry) => ({
        date: new Date(`${entry.date}T12:00:00-03:00`),
        amount: entry.amount,
        accountType: "BANK",
        category: "Salário",
        description: "SALARIO EMPRESA",
      }),
    );
    markThirteenthSalaries(txs);
    assert.deepEqual(
      txs.map((tx) => tx.category),
      ["Salário", "Salário", "Salário", "Salário", "Salário", "Renda não recorrente"],
    );
  });
});
