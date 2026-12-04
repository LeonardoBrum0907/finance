import { test } from "node:test";
import assert from "node:assert/strict";
import { manualEditFlags, statementBillUpdate, type RecurringBillManualFields } from "./recurringBills";

const detected = { expectedAmount: 55.9, dayOfMonth: 6 };

function bill(overrides: Partial<RecurringBillManualFields> = {}): RecurringBillManualFields {
  return { expectedAmount: 50, dayOfMonth: 10, amountEditedByUser: false, dayEditedByUser: false, ...overrides };
}

test("sem edição, o extrato atualiza valor e dia", () => {
  assert.deepEqual(statementBillUpdate(bill(), detected), { expectedAmount: 55.9, dayOfMonth: 6 });
});

test("valor editado não volta com o extrato, o dia continua seguindo", () => {
  assert.deepEqual(statementBillUpdate(bill({ amountEditedByUser: true }), detected), { dayOfMonth: 6 });
});

test("dia editado não volta com o extrato, o valor continua seguindo", () => {
  assert.deepEqual(statementBillUpdate(bill({ dayEditedByUser: true }), detected), { expectedAmount: 55.9 });
});

test("valor e dia editados: o extrato não muda nada", () => {
  assert.deepEqual(statementBillUpdate(bill({ amountEditedByUser: true, dayEditedByUser: true }), detected), {});
});

test("conciliação só manda o valor; o dia fica como está", () => {
  assert.deepEqual(statementBillUpdate(bill(), { expectedAmount: 52 }), { expectedAmount: 52 });
  assert.deepEqual(statementBillUpdate(bill({ amountEditedByUser: true }), { expectedAmount: 52 }), {});
});

test("salvar o editar sem mudar valor nem dia não marca edição", () => {
  assert.deepEqual(manualEditFlags(bill(), { expectedAmount: 50, dayOfMonth: 10 }), {});
});

test("só o campo que mudou fica marcado como editado", () => {
  assert.deepEqual(manualEditFlags(bill(), { expectedAmount: 50, dayOfMonth: 12 }), { dayEditedByUser: true });
  assert.deepEqual(manualEditFlags(bill(), { expectedAmount: 45.5, dayOfMonth: 10 }), { amountEditedByUser: true });
});

test("salvar de novo uma conta já editada mantém a marca", () => {
  // Sem campo nas marcas, o update não mexe nelas.
  assert.deepEqual(
    manualEditFlags(bill({ amountEditedByUser: true }), { expectedAmount: 50, dayOfMonth: 10 }),
    {},
  );
});

test("voltar a seguir o extrato desfaz as duas marcas", () => {
  assert.deepEqual(
    manualEditFlags(bill({ amountEditedByUser: true, dayEditedByUser: true }), { followStatement: true }),
    { amountEditedByUser: false, dayEditedByUser: false },
  );
});
