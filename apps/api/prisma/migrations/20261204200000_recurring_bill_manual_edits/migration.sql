-- Valor e dia de vencimento editados pelo usuário não voltam com a sincronização do extrato.

-- AlterTable
ALTER TABLE "RecurringBill" ADD COLUMN     "amountEditedByUser" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "dayEditedByUser" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ManagedAccount" ADD COLUMN     "amountEditedByUser" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "dayEditedByUser" BOOLEAN NOT NULL DEFAULT false;
