-- Contas fixas: desde quando, apelido e tipo (assinatura ou essencial).

-- AlterTable
ALTER TABLE "RecurringBill" ADD COLUMN     "firstChargeDate" TIMESTAMP(3),
ADD COLUMN     "nickname" TEXT,
ADD COLUMN     "billKind" TEXT;

-- AlterTable
ALTER TABLE "ManagedAccount" ADD COLUMN     "firstChargeDate" TIMESTAMP(3),
ADD COLUMN     "nickname" TEXT,
ADD COLUMN     "billKind" TEXT;

-- Preenche "desde quando" com a cobrança paga mais antiga já registrada.
UPDATE "RecurringBill" AS b
SET "firstChargeDate" = o."first"
FROM (
  SELECT "billId", MIN(COALESCE("paidAt", "dueDate")) AS "first"
  FROM "RecurringBillOccurrence"
  WHERE "status" = 'paid' AND "transactionId" IS NOT NULL
  GROUP BY "billId"
) AS o
WHERE o."billId" = b."id";

UPDATE "ManagedAccount" AS m
SET "firstChargeDate" = b."firstChargeDate"
FROM "RecurringBill" AS b
WHERE m."legacyRecurringBillId" = b."id";
