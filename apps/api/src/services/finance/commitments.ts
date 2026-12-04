import type {
  CommitmentStatus,
  InstallmentStatus,
  PaymentCommitmentDTO,
  PaymentInstallmentDTO,
  TransactionCommitmentSummary,
  TransactionDetailDTO,
  TransactionRecurringBillDTO,
} from "@finance/shared";
import {
  descriptionMatchesPersonName,
  cardBillDueDateKey,
  groupCardInstallmentSeries,
  isCardInstallmentPaid,
  isCreditAccount,
  isTransactionOutflow,
  todayDateKeyInTimeZone,
} from "@finance/shared";
import type { PaymentCommitment, PaymentInstallment, Transaction } from "@prisma/client";
import { prisma } from "../../prisma.js";
import { syncFromCommitment } from "./managedAccounts.js";

const AMOUNT_TOLERANCE = 0.01;
const DATE_TOLERANCE_DAYS = 3;

type CommitmentWithInstallments = PaymentCommitment & {
  installments: PaymentInstallment[];
};

export function clampDayOfMonth(year: number, month: number, day: number): number {
  const maxDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Math.min(day, maxDay);
}

export function computeInstallmentDueDate(
  anchorDate: Date,
  sequence: number,
  dayOfMonth: number | null,
): Date {
  if (sequence <= 1) return new Date(anchorDate);

  const monthsToAdd = sequence - 1;
  const anchorDay = dayOfMonth ?? anchorDate.getUTCDate();
  const target = new Date(anchorDate);
  target.setUTCMonth(target.getUTCMonth() + monthsToAdd);
  const day = clampDayOfMonth(target.getUTCFullYear(), target.getUTCMonth(), anchorDay);
  target.setUTCDate(day);
  return target;
}

function serializeInstallment(inst: PaymentInstallment): PaymentInstallmentDTO {
  return {
    id: inst.id,
    sequence: inst.sequence,
    dueDate: inst.dueDate.toISOString(),
    amount: inst.amount,
    status: inst.status as InstallmentStatus,
    transactionId: inst.transactionId,
    paidAt: inst.paidAt?.toISOString() ?? null,
  };
}

export function serializeCommitment(commitment: CommitmentWithInstallments): PaymentCommitmentDTO {
  const installments = [...commitment.installments].sort((a, b) => a.sequence - b.sequence);
  const paidCount = installments.filter((i) => i.status === "paid").length;
  const pendingCount = installments.filter((i) => i.status === "pending").length;

  return {
    id: commitment.id,
    title: commitment.title,
    payeeName: commitment.payeeName,
    notes: commitment.notes,
    totalAmount: commitment.totalAmount,
    installmentAmount: commitment.installmentAmount,
    totalInstallments: commitment.totalInstallments,
    dayOfMonth: commitment.dayOfMonth,
    status: commitment.status as CommitmentStatus,
    source: commitment.source === "auto_detected" ? "auto_detected" : "manual",
    anchorTransactionId: commitment.anchorTransactionId,
    paidCount,
    pendingCount,
    installments: installments.map(serializeInstallment),
    createdAt: commitment.createdAt.toISOString(),
    updatedAt: commitment.updatedAt.toISOString(),
  };
}

export function buildCommitmentSummary(
  commitment: CommitmentWithInstallments,
  transactionId: string,
): TransactionCommitmentSummary | null {
  const installment = commitment.installments.find((i) => i.transactionId === transactionId);
  if (!installment) return null;

  const paidCount = commitment.installments.filter((i) => i.status === "paid").length;
  const pendingCount = commitment.installments.filter((i) => i.status === "pending").length;

  return {
    commitmentId: commitment.id,
    title: commitment.title,
    sequence: installment.sequence,
    totalInstallments: commitment.totalInstallments,
    paidCount,
    pendingCount,
  };
}

async function refreshCommitmentStatus(commitmentId: string): Promise<void> {
  const commitment = await prisma.paymentCommitment.findUnique({
    where: { id: commitmentId },
    include: { installments: true },
  });
  if (!commitment) return;

  if (commitment.status !== "cancelled" && commitment.status !== "trashed") {
    const allPaid = commitment.installments.every(
      (i) => i.status === "paid" || i.status === "skipped",
    );
    if (allPaid && commitment.installments.length > 0) {
      await prisma.paymentCommitment.update({
        where: { id: commitmentId },
        data: { status: "completed" },
      });
    }
  }

  await syncFromCommitment(commitmentId);
}

export interface CreateCommitmentParams {
  userId: string;
  transactionId: string;
  title: string;
  payeeName?: string;
  notes?: string;
  totalAmount: number;
  installmentAmount: number;
  totalInstallments: number;
  dayOfMonth?: number;
}

export async function createCommitmentFromTransaction(
  params: CreateCommitmentParams,
): Promise<PaymentCommitmentDTO> {
  const transaction = await prisma.transaction.findFirst({
    where: {
      id: params.transactionId,
      trashedAt: null,
      account: { connection: { person: { userId: params.userId } } },
    },
    include: {
      installmentPayment: true,
      anchorCommitment: true,
    },
  });

  if (!transaction) {
    throw new Error("Transação não encontrada");
  }
  if (transaction.installmentPayment || transaction.anchorCommitment) {
    throw new Error("Esta transação já está vinculada a um compromisso");
  }

  const anchorDate = transaction.date;
  const dayOfMonth = params.dayOfMonth ?? anchorDate.getUTCDate();

  const installmentsData = Array.from({ length: params.totalInstallments }, (_, idx) => {
    const sequence = idx + 1;
    const dueDate = computeInstallmentDueDate(anchorDate, sequence, dayOfMonth);
    const isFirst = sequence === 1;
    return {
      sequence,
      dueDate,
      amount: params.installmentAmount,
      status: isFirst ? "paid" : "pending",
      transactionId: isFirst ? transaction.id : null,
      paidAt: isFirst ? anchorDate : null,
    };
  });

  const commitment = await prisma.paymentCommitment.create({
    data: {
      userId: params.userId,
      title: params.title,
      payeeName: params.payeeName ?? null,
      notes: params.notes ?? null,
      totalAmount: params.totalAmount,
      installmentAmount: params.installmentAmount,
      totalInstallments: params.totalInstallments,
      dayOfMonth,
      anchorTransactionId: transaction.id,
      installments: { create: installmentsData },
    },
    include: { installments: true },
  });

  await refreshCommitmentStatus(commitment.id);
  const refreshed = await prisma.paymentCommitment.findUniqueOrThrow({
    where: { id: commitment.id },
    include: { installments: true },
  });

  return serializeCommitment(refreshed);
}

export async function loadCommitmentSummariesForTransactions(
  userId: string,
  transactionIds: string[],
): Promise<Map<string, TransactionCommitmentSummary>> {
  if (transactionIds.length === 0) return new Map();

  const installments = await prisma.paymentInstallment.findMany({
    where: {
      transactionId: { in: transactionIds },
      commitment: { userId, status: { not: "trashed" } },
    },
    include: {
      commitment: { include: { installments: true } },
    },
  });

  const map = new Map<string, TransactionCommitmentSummary>();
  for (const inst of installments) {
    const summary = buildCommitmentSummary(inst.commitment, inst.transactionId!);
    if (summary) map.set(inst.transactionId!, summary);
  }
  return map;
}

function toDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function diffDays(a: string, b: string): number {
  const ms = new Date(b).getTime() - new Date(a).getTime();
  return Math.round(ms / 86_400_000);
}

function amountsMatch(a: number, b: number): boolean {
  return Math.abs(Math.abs(a) - Math.abs(b)) <= AMOUNT_TOLERANCE;
}

export async function matchCommitmentInstallments(userId: string): Promise<number> {
  const pendingInstallments = await prisma.paymentInstallment.findMany({
    where: {
      status: "pending",
      commitment: { userId, status: "active" },
    },
    include: { commitment: true },
    orderBy: [{ commitmentId: "asc" }, { sequence: "asc" }],
  });

  if (pendingInstallments.length === 0) return 0;

  const linkedTxIds = new Set(
    (
      await prisma.paymentInstallment.findMany({
        where: { transactionId: { not: null }, commitment: { userId } },
        select: { transactionId: true },
      })
    )
      .map((i) => i.transactionId)
      .filter((id): id is string => id !== null),
  );

  const candidateTransactions = await prisma.transaction.findMany({
    where: {
      id: { notIn: [...linkedTxIds] },
      trashedAt: null,
      account: { connection: { person: { userId } } },
    },
    include: {
      account: { select: { type: true } },
    },
    orderBy: { date: "desc" },
    take: 500,
  });

  let matched = 0;

  for (const installment of pendingInstallments) {
    const { commitment } = installment;
    if (!commitment.payeeName) continue;

    const dueKey = toDateKey(installment.dueDate);
    const candidates = candidateTransactions.filter((tx) => {
      if (linkedTxIds.has(tx.id)) return false;
      if (isCreditAccount(tx.account.type)) return false;
      if (!isTransactionOutflow(tx.amount, tx.account.type)) return false;
      if (!amountsMatch(tx.amount, commitment.installmentAmount)) return false;
      if (!descriptionMatchesPersonName(tx.description, commitment.payeeName!)) return false;

      const txKey = toDateKey(tx.date);
      return Math.abs(diffDays(dueKey, txKey)) <= DATE_TOLERANCE_DAYS;
    });

    if (candidates.length !== 1) continue;

    const tx = candidates[0]!;

    await prisma.paymentInstallment.update({
      where: { id: installment.id },
      data: {
        status: "paid",
        transactionId: tx.id,
        paidAt: tx.date,
      },
    });

    linkedTxIds.add(tx.id);
    matched += 1;
    await refreshCommitmentStatus(commitment.id);
  }

  return matched;
}

export async function sumPendingInstallmentsInRange(
  userId: string,
  from: string,
  to: string,
): Promise<number> {
  const installments = await prisma.paymentInstallment.findMany({
    where: {
      status: "pending",
      dueDate: {
        gte: new Date(`${from}T00:00:00.000Z`),
        lte: new Date(`${to}T23:59:59.999Z`),
      },
      commitment: { userId, status: "active" },
    },
    select: { amount: true },
  });

  return installments.reduce((sum, i) => sum + i.amount, 0);
}

export async function loadCommitmentForTransaction(
  userId: string,
  transactionId: string,
): Promise<CommitmentWithInstallments | null> {
  const byAnchor = await prisma.paymentCommitment.findFirst({
    where: { userId, anchorTransactionId: transactionId, status: { not: "trashed" } },
    include: { installments: true },
  });
  if (byAnchor) return byAnchor;

  const installment = await prisma.paymentInstallment.findFirst({
    where: { transactionId, commitment: { userId, status: { not: "trashed" } } },
    include: { commitment: { include: { installments: true } } },
  });
  return installment?.commitment ?? null;
}

export async function updateCommitment(
  userId: string,
  commitmentId: string,
  data: { title?: string; payeeName?: string | null; notes?: string | null; status?: string },
): Promise<PaymentCommitmentDTO> {
  const existing = await prisma.paymentCommitment.findFirst({
    where: { id: commitmentId, userId },
  });
  if (!existing) throw new Error("Compromisso não encontrado");

  const updated = await prisma.paymentCommitment.update({
    where: { id: commitmentId },
    data: {
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.payeeName !== undefined ? { payeeName: data.payeeName } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
    },
    include: { installments: true },
  });

  await syncFromCommitment(commitmentId);
  return serializeCommitment(updated);
}

export async function listUserCommitments(userId: string): Promise<PaymentCommitmentDTO[]> {
  const commitments = await prisma.paymentCommitment.findMany({
    where: { userId, status: { in: ["active", "completed", "cancelled"] } },
    include: {
      installments: true,
      anchorTx: {
        include: {
          account: {
            include: {
              connection: { include: { person: { select: { id: true, name: true } } } },
            },
          },
        },
      },
    },
    orderBy: { updatedAt: "desc" },
  });
  return commitments.map((commitment) => ({
    ...serializeCommitment(commitment),
    personId: commitment.anchorTx?.account.connection.person.id ?? null,
    personName: commitment.anchorTx?.account.connection.person.name ?? null,
  }));
}

/** @deprecated Use listUserCommitments */
export async function listActiveCommitments(userId: string): Promise<PaymentCommitmentDTO[]> {
  const items = await listUserCommitments(userId);
  return items.filter((item) => item.status === "active" || item.status === "completed");
}

export function extractPayeeFromDescription(description: string): string | null {
  const upper = description.toUpperCase();
  const pixMatch = upper.match(/PIX\s+(?:ENVIADO|RECEBIDO)\s+(.+)/);
  if (pixMatch?.[1]) {
    return pixMatch[1].trim().replace(/\s*\|.*$/, "").trim() || null;
  }
  const transferMatch = upper.match(/TRANSFER[EÊ]NCIA\s+(?:ENVIADA|RECEBIDA)\s*\|?\s*(.+)/);
  if (transferMatch?.[1]) {
    return transferMatch[1].trim() || null;
  }
  return null;
}

export type TransactionWithAccount = Transaction & {
  account: {
    id: string;
    name: string;
    type: string | null;
    connection: { person: { id: string; name: string } };
  };
};

export function toTransactionDetailFields(
  tx: TransactionWithAccount,
  category: string | null,
  commitment: CommitmentWithInstallments | null,
  recurringBill: TransactionRecurringBillDTO | null = null,
): TransactionDetailDTO {
  const commitmentDto = commitment ? serializeCommitment(commitment) : null;
  const commitmentSummary =
    commitment && tx.id ? buildCommitmentSummary(commitment, tx.id) : null;

  return {
    id: tx.id,
    date: tx.date.toISOString(),
    description: tx.description,
    amount: tx.amount,
    currencyCode: tx.currencyCode,
    category,
    userCategory: tx.userCategory,
    categorySource: tx.categorySource,
    merchantName: tx.merchantName,
    accountId: tx.account.id,
    accountName: tx.account.name,
    accountType: tx.account.type,
    personId: tx.account.connection.person.id,
    personName: tx.account.connection.person.name,
    commitment: commitmentDto,
    commitmentSummary,
    recurringBill,
  };
}

const CARD_INSTALLMENT_LOOKBACK_MONTHS = 12;
/** Parcela de cartão vencida já foi cobrada na fatura, mesmo que a Pluggy ainda não a mostre. */
const CARD_INSTALLMENT_ASSUME_PAID_DAYS = 0;

function addMonthsKeepingDay(anchor: Date, months: number): Date {
  const day = anchor.getUTCDate();
  const target = new Date(anchor);
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + months);
  target.setUTCDate(clampDayOfMonth(target.getUTCFullYear(), target.getUTCMonth(), day));
  return target;
}

/**
 * Cria e atualiza compromissos a partir das compras parceladas do cartão ("Loja 1/3").
 * Cada parcela vista fica ligada à transação e só conta como paga quando a fatura em
 * que ela cai vence; até lá fica pendente. As anteriores ao histórico e as
 * que venceram sem lançamento contam como pagas, porque o cartão cobra sozinho. As
 * futuras ficam pendentes. Compromissos cancelados pelo usuário não voltam.
 */
export async function detectCardInstallmentPlans(userId: string): Promise<number> {
  const dateFrom = new Date();
  dateFrom.setMonth(dateFrom.getMonth() - CARD_INSTALLMENT_LOOKBACK_MONTHS);

  const transactions = await prisma.transaction.findMany({
    where: {
      date: { gte: dateFrom },
      trashedAt: null,
      account: { type: "CREDIT", connection: { person: { userId } } },
    },
    include: {
      account: {
        select: { type: true, billDueDay: true, creditBills: { select: { dueDate: true } } },
      },
    },
  });

  const billDueByTx = new Map<string, string | null>();
  for (const tx of transactions) {
    billDueByTx.set(
      tx.id,
      cardBillDueDateKey(
        tx.billForecastMonth,
        tx.account.billDueDay,
        tx.account.creditBills.map((bill) => bill.dueDate.toISOString()),
      ),
    );
  }
  const isPaid = (tx: { id: string; date: string }, todayKey: string) =>
    isCardInstallmentPaid(tx.date, billDueByTx.get(tx.id) ?? null, todayKey);
  /** A parcela vence junto com a fatura em que cai (ou na própria data, sem fatura). */
  const dueDateFor = (tx: { id: string; date: string }) => {
    const billDue = billDueByTx.get(tx.id);
    return billDue ? new Date(`${billDue}T12:00:00.000Z`) : new Date(tx.date);
  };

  const series = groupCardInstallmentSeries(
    transactions.map((tx) => ({
      id: tx.id,
      date: tx.date.toISOString(),
      description: tx.description,
      amount: tx.amount,
      merchantName: tx.merchantName,
      accountId: tx.accountId,
      accountType: tx.account.type,
    })),
  );
  if (series.length === 0) return 0;

  const seriesTxIds = series.flatMap((plan) => [...plan.slots.values()].map((tx) => tx.id));
  const [linkedInstallments, anchoredCommitments] = await Promise.all([
    prisma.paymentInstallment.findMany({
      where: { transactionId: { in: seriesTxIds } },
      select: { transactionId: true, commitmentId: true },
    }),
    prisma.paymentCommitment.findMany({
      where: { anchorTransactionId: { in: seriesTxIds } },
      select: { id: true, anchorTransactionId: true },
    }),
  ]);
  const commitmentByTx = new Map<string, string>();
  for (const inst of linkedInstallments) commitmentByTx.set(inst.transactionId!, inst.commitmentId);
  for (const c of anchoredCommitments) {
    if (!commitmentByTx.has(c.anchorTransactionId!)) commitmentByTx.set(c.anchorTransactionId!, c.id);
  }

  const today = todayDateKeyInTimeZone();
  const assumePaidBefore = new Date(`${today}T12:00:00.000Z`);
  assumePaidBefore.setUTCDate(assumePaidBefore.getUTCDate() - CARD_INSTALLMENT_ASSUME_PAID_DAYS);

  let created = 0;

  for (const plan of series) {
    const slots = [...plan.slots.entries()].sort((a, b) => a[0] - b[0]);
    const [anchorSeq, anchorTx] = slots[0]!;
    const anchorDate = dueDateFor(anchorTx);
    const expectedDue = (sequence: number) => addMonthsKeepingDay(anchorDate, sequence - anchorSeq);

    const existingId = slots.map(([, tx]) => commitmentByTx.get(tx.id)).find(Boolean);

    if (existingId) {
      const commitment = await prisma.paymentCommitment.findUnique({
        where: { id: existingId },
        include: { installments: true },
      });
      // Cancelado ou na lixeira: a detecção não recria nem mexe.
      if (!commitment || commitment.status === "cancelled" || commitment.status === "trashed") continue;
      if (commitment.totalInstallments !== plan.totalInstallments) continue;

      let changed = false;
      let reopened = false;
      for (const [sequence, tx] of slots) {
        const installment = commitment.installments.find((i) => i.sequence === sequence);
        if (!installment) continue;
        const posted = isPaid(tx, today);
        const due = dueDateFor(tx);

        if (!installment.transactionId) {
          await prisma.paymentInstallment.update({
            where: { id: installment.id },
            data: {
              status: posted ? "paid" : "pending",
              transactionId: tx.id,
              paidAt: posted ? due : null,
              dueDate: due,
            },
          });
          if (!posted && installment.status === "paid") reopened = true;
          changed = true;
          continue;
        }
        if (installment.transactionId !== tx.id) continue;

        const data: { dueDate?: Date; status?: string; paidAt?: Date | null } = {};
        if (installment.dueDate.getTime() !== due.getTime()) data.dueDate = due;
        if (posted && installment.status === "pending") {
          data.status = "paid";
          data.paidAt = due;
        } else if (
          !posted &&
          installment.status === "paid" &&
          commitment.source === "auto_detected"
        ) {
          // Parcela numa fatura que ainda não venceu: ainda não foi paga.
          data.status = "pending";
          data.paidAt = null;
          reopened = true;
        }
        if (Object.keys(data).length > 0) {
          await prisma.paymentInstallment.update({ where: { id: installment.id }, data });
          changed = true;
        }
      }
      if (commitment.source === "auto_detected") {
        for (const installment of commitment.installments) {
          if (installment.status !== "pending" || plan.slots.has(installment.sequence)) continue;
          const due = expectedDue(installment.sequence);
          const assumedPaid = due < assumePaidBefore;
          if (!assumedPaid && installment.dueDate.getTime() === due.getTime()) continue;
          await prisma.paymentInstallment.update({
            where: { id: installment.id },
            data: { dueDate: due, ...(assumedPaid ? { status: "paid" } : {}) },
          });
          changed = true;
        }
      }
      if (reopened && commitment.status === "completed") {
        await prisma.paymentCommitment.update({
          where: { id: commitment.id },
          data: { status: "active" },
        });
      }
      if (changed) await refreshCommitmentStatus(commitment.id);
      continue;
    }

    const installments = Array.from({ length: plan.totalInstallments }, (_, idx) => {
      const sequence = idx + 1;
      const seen = plan.slots.get(sequence);
      if (seen) {
        const posted = isPaid(seen, today);
        const due = dueDateFor(seen);
        return {
          sequence,
          amount: Math.abs(seen.amount),
          dueDate: due,
          status: posted ? "paid" : "pending",
          transactionId: seen.id,
          paidAt: posted ? due : null,
        };
      }
      const dueDate = expectedDue(sequence);
      const assumedPaid = sequence < anchorSeq || dueDate < assumePaidBefore;
      return {
        sequence,
        amount: plan.installmentAmount,
        dueDate,
        status: assumedPaid ? "paid" : "pending",
        transactionId: null,
        paidAt: null,
      };
    });

    const commitment = await prisma.paymentCommitment.create({
      data: {
        userId,
        title: plan.title,
        totalAmount: Math.round(plan.installmentAmount * plan.totalInstallments * 100) / 100,
        installmentAmount: plan.installmentAmount,
        totalInstallments: plan.totalInstallments,
        dayOfMonth: anchorDate.getUTCDate(),
        source: "auto_detected",
        accountId: plan.accountId,
        anchorTransactionId: anchorTx.id,
        installments: { create: installments },
      },
    });
    await refreshCommitmentStatus(commitment.id);
    created += 1;
  }

  return created;
}

export class CommitmentRuleError extends Error {}

export interface StandaloneCommitmentParams {
  userId: string;
  title: string;
  payeeName?: string | null;
  notes?: string | null;
  installmentAmount: number;
  totalInstallments: number;
  /** Vencimento da 1ª parcela (AAAA-MM-DD). As outras caem no mesmo dia dos meses seguintes. */
  firstDueDate: string;
}

/**
 * Compromisso avulso, sem transação de origem (ex.: carnê, empréstimo combinado). Todas as
 * parcelas começam pendentes; o casamento com o extrato marca as pagas.
 *
 * @example await createStandaloneCommitment({ userId, title: "Curso", installmentAmount: 150, totalInstallments: 6, firstDueDate: "2026-12-10" })
 */
export async function createStandaloneCommitment(
  params: StandaloneCommitmentParams,
): Promise<PaymentCommitmentDTO> {
  const anchor = new Date(`${params.firstDueDate}T12:00:00.000Z`);
  const dayOfMonth = anchor.getUTCDate();
  const installmentAmount = Math.round(params.installmentAmount * 100) / 100;
  const commitment = await prisma.paymentCommitment.create({
    data: {
      userId: params.userId,
      title: params.title,
      payeeName: params.payeeName ?? null,
      notes: params.notes ?? null,
      totalAmount: Math.round(installmentAmount * params.totalInstallments * 100) / 100,
      installmentAmount,
      totalInstallments: params.totalInstallments,
      dayOfMonth,
      installments: {
        create: Array.from({ length: params.totalInstallments }, (_, idx) => ({
          sequence: idx + 1,
          dueDate: computeInstallmentDueDate(anchor, idx + 1, dayOfMonth),
          amount: installmentAmount,
          status: "pending",
        })),
      },
    },
    include: { installments: true },
  });
  await syncFromCommitment(commitment.id);
  return serializeCommitment(commitment);
}

async function findUserCommitment(userId: string, id: string) {
  const commitment = await prisma.paymentCommitment.findFirst({ where: { id, userId } });
  if (!commitment) throw new CommitmentRuleError("Compromisso não encontrado.");
  return commitment;
}

/**
 * Lixeira: status "trashed" (a detecção de parcelamentos não recria) e some de Compromissos.
 * Volta com restoreCommitment em até 30 dias.
 */
export async function trashCommitment(userId: string, id: string, now = new Date()): Promise<void> {
  const commitment = await findUserCommitment(userId, id);
  if (commitment.status === "trashed") throw new CommitmentRuleError("O compromisso já está na lixeira.");
  await prisma.paymentCommitment.update({
    where: { id },
    data: { status: "trashed", statusBeforeTrash: commitment.status, trashedAt: now },
  });
  await syncFromCommitment(id);
}

export async function restoreCommitment(userId: string, id: string): Promise<void> {
  const commitment = await findUserCommitment(userId, id);
  if (commitment.status !== "trashed") throw new CommitmentRuleError("O compromisso não está na lixeira.");
  await prisma.paymentCommitment.update({
    where: { id },
    data: { status: commitment.statusBeforeTrash ?? "active", statusBeforeTrash: null, trashedAt: null },
  });
  await refreshCommitmentStatus(id);
}
