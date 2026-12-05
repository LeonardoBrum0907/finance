import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  billCycleKeyForPayment,
  buildBillCycles,
  FINE_GRAINED_CATEGORIES,
  fixedBillEntryState,
  isCreditAccount,
  isInvestmentAccount,
  isTransactionOutflow,
  markInternalTransfers,
  todayDateKeyInTimeZone,
  toLocalDateKey,
  type BillCycleSummary,
} from "@finance/shared";
import { prisma } from "../../prisma.js";
import { getSpendingByCategory } from "../../services/finance/aggregates.js";
import { buildBillCyclesForUser, loadBillCycleInput } from "../../services/finance/billCycles.js";
import { listUserCommitments, loadCommitmentForTransaction } from "../../services/finance/commitments.js";
import {
  isManualItemId,
  isManualTransactionId,
  purgeExpiredTrash,
  trashPurgeDate,
} from "../../services/finance/manualTransactions.js";
import { effectiveTransactionCategory } from "../../services/transactionCategory.js";
import type { FinancialTransaction } from "../../services/finance/types.js";
import { externalText } from "../domain/externalText.js";
import { registerFixedBillReadTools } from "./fixedBillTools.js";
import { PURCHASE_METHODS, withSimulatedPurchase } from "../domain/simulatedPurchase.js";
import { day, id, McpRuleError, READ, reader, type ToolContext } from "../toolKit.js";

const MONTH = /^\d{4}-\d{2}$/;
const MAX_PAGE_SIZE = 50;
const MAX_RANGE_DAYS = 400;

const round = (value: number) => Math.round(value * 100) / 100;

/** Confere que a pessoa é do usuário do token. */
async function assertPerson(ctx: ToolContext, personId: string | undefined): Promise<void> {
  if (!personId) return;
  const person = await prisma.person.findFirst({ where: { id: personId, userId: ctx.userId }, select: { id: true } });
  if (!person) throw new McpRuleError("Pessoa não encontrada. Veja os ids em listar_pessoas_e_contas.");
}

function accountKind(account: { type: string | null }, pluggyItemId: string): string {
  if (isManualItemId(pluggyItemId)) return "manual";
  if (isCreditAccount(account.type)) return "cartao";
  if (isInvestmentAccount(account.type)) return "investimento";
  return "conta_corrente";
}

function rangeFor(from: string | undefined, to: string | undefined): { gte: Date; lte: Date; from: string; to: string } {
  const today = todayDateKeyInTimeZone();
  const end = to ?? today;
  const start = from ?? `${end.slice(0, 7)}-01`;
  if (start > end) throw new McpRuleError("A data inicial é depois da final.");
  const gte = new Date(`${start}T00:00:00.000Z`);
  const lte = new Date(`${end}T23:59:59.999Z`);
  if (lte.getTime() - gte.getTime() > MAX_RANGE_DAYS * 86_400_000) {
    throw new McpRuleError(`Período de no máximo ${MAX_RANGE_DAYS} dias.`);
  }
  return { gte, lte, from: start, to: end };
}

/** Filtro de categoria no banco: a escolhida pela pessoa vale mais que a automática. */
function categoryWhere(category: string): Prisma.TransactionWhereInput {
  return {
    OR: [
      { userCategory: { equals: category, mode: "insensitive" } },
      { userCategory: null, category: { equals: category, mode: "insensitive" } },
    ],
  };
}

const transactionInclude = {
  account: {
    select: {
      id: true,
      name: true,
      type: true,
      connection: { select: { pluggyItemId: true, person: { select: { id: true, name: true } } } },
    },
  },
} as const;

type TransactionRow = Prisma.TransactionGetPayload<{ include: typeof transactionInclude }>;

/** Transação como a IA vê: sem número de conta nem ids da Pluggy; textos do extrato como dado. */
function serializeTransaction(tx: TransactionRow) {
  const outflow = isTransactionOutflow(tx.amount, tx.account.type);
  return {
    id: tx.id,
    data: toLocalDateKey(tx.date),
    tipo: outflow ? "saida" : "entrada",
    valor: round(Math.abs(tx.amount)),
    categoria: effectiveTransactionCategory(tx) ?? "Outros",
    descricaoDoExtrato: externalText(tx.description),
    estabelecimento: externalText(tx.merchantName),
    observacao: externalText(tx.notes),
    conta: { id: tx.account.id, nome: tx.account.name, tipo: accountKind(tx.account, tx.account.connection.pluggyItemId) },
    pessoa: { id: tx.account.connection.person.id, nome: tx.account.connection.person.name },
    manual: isManualTransactionId(tx.pluggyTransactionId),
    faturaDoCartao: isCreditAccount(tx.account.type) ? tx.billForecastMonth : null,
  };
}

function serializeCycle(cycle: BillCycleSummary) {
  return {
    fatura: cycle.cycleKey,
    situacao: { paid: "paga", closed: "fechada", open: "aberta", future: "futura" }[cycle.status],
    comprasDe: cycle.purchaseFrom,
    comprasAte: cycle.purchaseTo,
    vencimento: cycle.dueDate,
    pagaEm: cycle.paidOn,
    totalDasFaturas: cycle.billTotal,
    cartoes: cycle.bills.map((bill) => ({
      cartaoId: bill.accountId,
      cartao: bill.accountName,
      fechamento: bill.closingDate,
      vencimento: bill.dueDate,
      lancado: bill.charged,
      previstoAinda: bill.expected,
      total: bill.amount,
      estimada: bill.estimated,
      pagaEm: bill.paidOn,
    })),
    previstosNoCartao: cycle.expectedCardItems.map((item) => ({ titulo: externalText(item.title), valor: item.amount })),
    dinheiro: cycle.money
      ? {
          saldoNoInicio: cycle.money.startingBalance,
          salarioAteOVencimento: cycle.money.salary,
          diaDoSalario: cycle.money.salaryDate,
          salarioDepoisDoVencimento: cycle.money.salaryAfterDue,
          saidasPrevistasNaConta: cycle.money.cashOutflows,
          saidas: cycle.money.cashItems.map((item) => ({ titulo: externalText(item.title), data: item.date, valor: item.amount })),
          disponivel: cycle.money.available,
          aindaPossoGastarNoCartao: cycle.money.leftover,
        }
      : null,
    sobrouNaConta: cycle.closingBank ? { dia: cycle.closingBank.date, saldo: cycle.closingBank.balance } : null,
  };
}

export function registerReadTools(server: McpServer): void {
  registerFixedBillReadTools(server);

  server.registerTool(
    "listar_pessoas_e_contas",
    {
      title: "Pessoas e contas",
      description: "Pessoas da família, com conexões com o banco (situação e última sincronização), contas, cartões (limite e disponível) e a conta de lançamentos manuais. Dá os ids para as outras ferramentas.",
      inputSchema: {},
      annotations: READ,
    },
    reader(async (_args: Record<string, never>, ctx) => {
      const people = await prisma.person.findMany({
        where: { userId: ctx.userId },
        include: { connections: { include: { accounts: true } } },
        orderBy: { createdAt: "asc" },
      });
      return {
        hoje: todayDateKeyInTimeZone(),
        pessoas: people.map((person) => ({
          id: person.id,
          nome: person.name,
          diaDoSalario: person.paydayDay,
          conexoes: person.connections
            .filter((connection) => !isManualItemId(connection.pluggyItemId))
            .map((connection) => ({
              id: connection.id,
              banco: connection.connectorName,
              situacao: connection.status,
              ultimaSincronizacao: connection.lastSyncedAt?.toISOString() ?? null,
            })),
          contas: person.connections.flatMap((connection) =>
            connection.accounts.map((account) => {
              const kind = accountKind(account, connection.pluggyItemId);
              return {
                id: account.id,
                nome: account.name,
                banco: isManualItemId(connection.pluggyItemId) ? null : connection.connectorName,
                tipo: kind,
                saldo: kind === "cartao" ? null : round(account.balance),
                limite: kind === "cartao" ? account.creditLimit : null,
                limiteDisponivel: kind === "cartao" ? account.availableCreditLimit : null,
                diaDoVencimento: kind === "cartao" ? account.billDueDay : null,
              };
            }),
          ),
        })),
      };
    }),
  );

  server.registerTool(
    "resumo_do_ciclo",
    {
      title: "Resumo do ciclo da fatura",
      description:
        "Ciclo da fatura (padrão: o ciclo em andamento): faturas de cada cartão, saldo, salário até o vencimento, saídas previstas e quanto ainda dá para gastar no cartão.",
      inputSchema: {
        fatura: z.string().regex(MONTH, "Use AAAA-MM.").optional().describe("mês da fatura (AAAA-MM); vazio = ciclo em andamento"),
        pessoa_id: id("da pessoa").optional(),
      },
      annotations: READ,
    },
    reader(async (args: { fatura?: string; pessoa_id?: string }, ctx) => {
      await assertPerson(ctx, args.pessoa_id);
      const result = await buildBillCyclesForUser(ctx.userId, args.pessoa_id);
      if (!result) return { aviso: "Nenhum cartão encontrado: o ciclo da fatura precisa de um cartão de crédito." };
      const key = args.fatura ?? result.openCycleKey;
      const cycle = result.cycles.find((c) => c.cycleKey === key);
      if (!cycle) {
        return { aviso: `Fatura ${key} fora do período calculado.`, faturasDisponiveis: result.cycles.map((c) => c.cycleKey) };
      }
      return {
        hoje: todayDateKeyInTimeZone(),
        cicloEmAndamento: result.openCycleKey,
        faturaDasComprasDeHoje: result.currentCycleKey,
        faturasDisponiveis: result.cycles.map((c) => c.cycleKey),
        ciclo: serializeCycle(cycle),
      };
    }),
  );

  server.registerTool(
    "listar_transacoes",
    {
      title: "Listar transações",
      description:
        "Transações com filtros (período, pessoa, conta, categoria, texto, tipo) e paginação, mais recentes primeiro. Padrão: do dia 1 do mês até hoje. Não traz as que estão na lixeira.",
      inputSchema: {
        de: day("data inicial").optional(),
        ate: day("data final").optional(),
        pessoa_id: id("da pessoa").optional(),
        conta_id: id("da conta ou cartão").optional(),
        categoria: z.string().max(80).optional().describe("categoria exata (veja listar_categorias)"),
        texto: z.string().min(2).max(80).optional().describe("trecho da descrição ou do estabelecimento"),
        tipo: z.enum(["saida", "entrada"]).optional(),
        pagina: z.number().int().min(1).max(1000).optional(),
        por_pagina: z.number().int().min(1).max(MAX_PAGE_SIZE).optional().describe(`até ${MAX_PAGE_SIZE}; padrão 20`),
      },
      annotations: READ,
    },
    reader(
      async (
        args: {
          de?: string;
          ate?: string;
          pessoa_id?: string;
          conta_id?: string;
          categoria?: string;
          texto?: string;
          tipo?: "saida" | "entrada";
          pagina?: number;
          por_pagina?: number;
        },
        ctx,
      ) => {
        await assertPerson(ctx, args.pessoa_id);
        const page = args.pagina ?? 1;
        const pageSize = args.por_pagina ?? 20;
        const range = rangeFor(args.de, args.ate);
        const and: Prisma.TransactionWhereInput[] = [
          { trashedAt: null },
          { date: { gte: range.gte, lte: range.lte } },
          { account: { connection: { person: { userId: ctx.userId, ...(args.pessoa_id ? { id: args.pessoa_id } : {}) } } } },
        ];
        if (args.conta_id) and.push({ accountId: args.conta_id });
        if (args.categoria) and.push(categoryWhere(args.categoria));
        if (args.texto) {
          and.push({
            OR: [
              { description: { contains: args.texto, mode: "insensitive" } },
              { merchantName: { contains: args.texto, mode: "insensitive" } },
            ],
          });
        }
        if (args.tipo) {
          // Na conta, saída é valor negativo; no cartão, compra é valor positivo.
          const out = args.tipo === "saida";
          and.push({
            OR: [
              { account: { type: "CREDIT" }, amount: out ? { gt: 0 } : { lt: 0 } },
              { account: { type: { not: "CREDIT" } }, amount: out ? { lt: 0 } : { gt: 0 } },
              { account: { type: null }, amount: out ? { lt: 0 } : { gt: 0 } },
            ],
          });
        }
        const where: Prisma.TransactionWhereInput = { AND: and };
        const [total, rows] = await Promise.all([
          prisma.transaction.count({ where }),
          prisma.transaction.findMany({
            where,
            include: transactionInclude,
            orderBy: [{ date: "desc" }, { id: "asc" }],
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
        ]);
        return {
          pagina: page,
          porPagina: pageSize,
          total,
          temMais: page * pageSize < total,
          transacoes: rows.map(serializeTransaction),
        };
      },
    ),
  );

  server.registerTool(
    "ver_transacao",
    {
      title: "Ver transação",
      description: "Uma transação com detalhes e o compromisso (parcelamento) a que está ligada, se houver.",
      inputSchema: { id: id("da transação") },
      annotations: READ,
    },
    reader(async (args: { id: string }, ctx) => {
      const tx = await prisma.transaction.findFirst({
        where: { id: args.id, trashedAt: null, account: { connection: { person: { userId: ctx.userId } } } },
        include: transactionInclude,
      });
      if (!tx) throw new McpRuleError("Transação não encontrada (ou está na lixeira: veja listar_lixeira).");
      const commitment = await loadCommitmentForTransaction(ctx.userId, tx.id);
      return {
        ...serializeTransaction(tx),
        podeEditar: isManualTransactionId(tx.pluggyTransactionId) ? "tudo" : "só categoria e observação",
        compromisso: commitment ? { id: commitment.id, titulo: externalText(commitment.title), status: commitment.status } : null,
      };
    }),
  );

  server.registerTool(
    "gastos_por_categoria",
    {
      title: "Gastos por categoria",
      description:
        "Soma das saídas por categoria num período (padrão: mês atual), com a mesma regra do painel: transferência entre contas próprias e pagamento de fatura não contam como gasto.",
      inputSchema: { de: day("data inicial").optional(), ate: day("data final").optional(), pessoa_id: id("da pessoa").optional() },
      annotations: READ,
    },
    reader(async (args: { de?: string; ate?: string; pessoa_id?: string }, ctx) => {
      await assertPerson(ctx, args.pessoa_id);
      const range = rangeFor(args.de, args.ate);
      // As transferências internas se acham pelos pares; por isso busca de todas as pessoas.
      const rows = await prisma.transaction.findMany({
        where: { trashedAt: null, date: { gte: range.gte, lte: range.lte }, account: { connection: { person: { userId: ctx.userId } } } },
        include: transactionInclude,
      });
      const txs: FinancialTransaction[] = rows.map((tx) => ({
        id: tx.id,
        date: tx.date,
        description: tx.description,
        amount: tx.amount,
        currencyCode: tx.currencyCode,
        category: effectiveTransactionCategory(tx),
        accountId: tx.account.id,
        accountName: tx.account.name,
        accountType: tx.account.type,
        personId: tx.account.connection.person.id,
        personName: tx.account.connection.person.name,
      }));
      markInternalTransfers(txs);
      const scoped = args.pessoa_id ? txs.filter((tx) => tx.personId === args.pessoa_id) : txs;
      const categories = getSpendingByCategory(scoped);
      return {
        de: range.from,
        ate: range.to,
        observacao: "Categorias agrupadas como no painel (ex.: Restaurantes entra em Alimentação).",
        total: round(categories.reduce((sum, c) => sum + c.total, 0)),
        categorias: categories.map((c) => ({ categoria: c.category, total: round(c.total), transacoes: c.count })),
      };
    }),
  );

  server.registerTool(
    "faturas_dos_cartoes",
    {
      title: "Faturas dos cartões",
      description: "Cartões com limite e disponível, e as faturas de cada um (pagas recentes, aberta e próximas), com vencimento, total e se está paga.",
      inputSchema: { pessoa_id: id("da pessoa").optional() },
      annotations: READ,
    },
    reader(async (args: { pessoa_id?: string }, ctx) => {
      await assertPerson(ctx, args.pessoa_id);
      const [result, cards] = await Promise.all([
        buildBillCyclesForUser(ctx.userId, args.pessoa_id),
        prisma.account.findMany({
          where: {
            type: "CREDIT",
            connection: { person: { userId: ctx.userId, ...(args.pessoa_id ? { id: args.pessoa_id } : {}) } },
          },
          select: { id: true, name: true, creditLimit: true, availableCreditLimit: true, billDueDay: true, billCloseDay: true },
        }),
      ]);
      return {
        hoje: todayDateKeyInTimeZone(),
        cicloEmAndamento: result?.openCycleKey ?? null,
        cartoes: cards.map((card) => ({
          id: card.id,
          nome: card.name,
          limite: card.creditLimit,
          limiteDisponivel: card.availableCreditLimit,
          diaDoVencimento: card.billDueDay,
          diaDoFechamento: card.billCloseDay,
          faturas: (result?.cycles ?? []).flatMap((cycle) =>
            cycle.bills
              .filter((bill) => bill.accountId === card.id)
              .map((bill) => ({
                fatura: cycle.cycleKey,
                situacaoDoCiclo: { paid: "paga", closed: "fechada", open: "aberta", future: "futura" }[cycle.status],
                fechamento: bill.closingDate,
                vencimento: bill.dueDate,
                total: bill.amount,
                estimada: bill.estimated,
                pagaEm: bill.paidOn,
                comoSoubeQueFoiPaga: bill.paidSource,
              })),
          ),
        })),
      };
    }),
  );

  server.registerTool(
    "listar_compromissos",
    {
      title: "Listar compromissos",
      description: "Parcelamentos e compromissos (detectados no cartão, criados de uma transação ou avulsos), com parcelas pagas, pendentes e o próximo vencimento.",
      inputSchema: { status: z.enum(["active", "completed", "cancelled"]).optional().describe("active = em andamento, completed = quitado, cancelled = cancelado") },
      annotations: READ,
    },
    reader(async (args: { status?: "active" | "completed" | "cancelled" }, ctx) => {
      const items = await listUserCommitments(ctx.userId);
      const today = todayDateKeyInTimeZone();
      return {
        compromissos: items
          .filter((item) => !args.status || item.status === args.status)
          .map((item) => {
            const next = item.installments.find((i) => i.status === "pending");
            return {
              id: item.id,
              titulo: externalText(item.title),
              favorecido: externalText(item.payeeName),
              observacao: externalText(item.notes),
              origem: item.source === "auto_detected" ? "detectado no cartão" : item.anchorTransactionId ? "de uma transação" : "avulso",
              status: item.status,
              valorDaParcela: item.installmentAmount,
              parcelas: item.totalInstallments,
              total: item.totalAmount,
              pagas: item.paidCount,
              pendentes: item.pendingCount,
              proximoVencimento: next ? next.dueDate.slice(0, 10) : null,
              atrasada: next ? next.dueDate.slice(0, 10) < today : false,
              pessoa: item.personName ?? null,
            };
          }),
      };
    }),
  );

  server.registerTool(
    "contas_a_vencer",
    {
      title: "Contas a vencer",
      description: "Contas fixas, parcelas e compras planejadas pendentes que vencem nos próximos dias (padrão 30), mais as atrasadas.",
      inputSchema: {
        dias: z.number().int().min(1).max(120).optional(),
        pessoa_id: id("da pessoa").optional(),
      },
      annotations: READ,
    },
    reader(async (args: { dias?: number; pessoa_id?: string }, ctx) => {
      await assertPerson(ctx, args.pessoa_id);
      const today = todayDateKeyInTimeZone();
      const until = new Date(`${today}T23:59:59.999Z`);
      until.setUTCDate(until.getUTCDate() + (args.dias ?? 30));
      const lateFrom = new Date(`${today}T00:00:00.000Z`);
      lateFrom.setUTCDate(lateFrom.getUTCDate() - 60);
      const entries = await prisma.managedAccountEntry.findMany({
        where: {
          status: "pending",
          dueDate: { gte: lateFrom, lte: until },
          managedAccount: {
            userId: ctx.userId,
            status: "active",
            ...(args.pessoa_id ? { personId: args.pessoa_id } : {}),
          },
        },
        include: { managedAccount: { include: { bankAccount: { select: { name: true, type: true } }, person: { select: { name: true } } } } },
        orderBy: { dueDate: "asc" },
        take: 200,
      });
      const kinds: Record<string, string> = { fixed_recurring: "conta fixa", installment_plan: "parcela", simulation: "compra planejada" };
      const items = entries.map((entry) => {
        const account = entry.managedAccount;
        const date = toLocalDateKey(entry.dueDate);
        const paidByCard = !!account.bankAccount && isCreditAccount(account.bankAccount.type);
        // Conta fixa no cartão que passou da data só não apareceu no extrato ainda.
        const state =
          account.kind === "fixed_recurring"
            ? fixedBillEntryState({ status: "pending", dueDate: date }, { paidByCard, today })
            : date < today
              ? "late"
              : "upcoming";
        return {
          titulo: externalText(account.nickname?.trim() || account.title),
          tipo: kinds[account.kind] ?? account.kind,
          vencimento: date,
          atrasada: state === "late",
          naoApareceuNoExtrato: state === "not_in_statement",
          valor: round(entry.amount),
          parcela: entry.sequence && account.totalInstallments ? `${entry.sequence}/${account.totalInstallments}` : null,
          noCartao: account.bankAccount && isCreditAccount(account.bankAccount.type) ? account.bankAccount.name : null,
          pessoa: account.person?.name ?? null,
        };
      });
      return { hoje: today, total: round(items.reduce((sum, item) => sum + item.valor, 0)), contas: items };
    }),
  );

  server.registerTool(
    "listar_categorias",
    {
      title: "Listar categorias",
      description: "Categorias que o app aceita nas transações.",
      inputSchema: {},
      annotations: READ,
    },
    reader(() => ({ categorias: FINE_GRAINED_CATEGORIES })),
  );

  server.registerTool(
    "listar_lixeira",
    {
      title: "Listar lixeira",
      description:
        "Transações e compromissos excluídos. Lançamento manual e compromisso podem voltar até a data em podeRestaurarAte; transação do banco fica oculta até ser restaurada.",
      inputSchema: {},
      annotations: READ,
    },
    reader(async (_args: Record<string, never>, ctx) => {
      await purgeExpiredTrash(ctx.userId);
      const [txs, commitments] = await Promise.all([
        prisma.transaction.findMany({
          where: { trashedAt: { not: null }, account: { connection: { person: { userId: ctx.userId } } } },
          include: transactionInclude,
          orderBy: { trashedAt: "desc" },
          take: 100,
        }),
        prisma.paymentCommitment.findMany({
          where: { userId: ctx.userId, status: "trashed" },
          orderBy: { trashedAt: "desc" },
          take: 100,
        }),
      ]);
      return {
        transacoes: txs.map((tx) => {
          const manual = isManualTransactionId(tx.pluggyTransactionId);
          return {
            ...serializeTransaction(tx),
            excluidaEm: tx.trashedAt!.toISOString(),
            situacao: manual ? "na lixeira" : "oculta (do banco)",
            podeRestaurarAte: manual ? toLocalDateKey(trashPurgeDate(tx.trashedAt!)) : null,
          };
        }),
        compromissos: commitments.map((c) => ({
          id: c.id,
          titulo: externalText(c.title),
          valorDaParcela: c.installmentAmount,
          parcelas: c.totalInstallments,
          excluidoEm: c.trashedAt?.toISOString() ?? null,
          podeRestaurarAte: c.trashedAt ? toLocalDateKey(trashPurgeDate(c.trashedAt)) : null,
        })),
      };
    }),
  );

  server.registerTool(
    "simular_compra",
    {
      title: "Simular compra",
      description:
        "Calcula o efeito de uma compra hipotética no ciclo da fatura (quanto sobra para gastar no cartão em cada fatura, antes e depois). Não grava nada.",
      inputSchema: {
        titulo: z.string().min(1).max(80).describe("o que seria comprado"),
        valor: z.number().positive().max(10_000_000).describe("valor total"),
        forma: z.enum(PURCHASE_METHODS).describe("pix, debito, credito_a_vista ou credito_parcelado"),
        parcelas: z.number().int().min(2).max(48).optional().describe("só no credito_parcelado"),
        cartao_id: id("do cartão (obrigatório no crédito se houver mais de um)").optional(),
        data: day("dia da compra; padrão hoje").optional(),
        pessoa_id: id("da pessoa").optional(),
      },
      annotations: READ,
    },
    reader(
      async (
        args: {
          titulo: string;
          valor: number;
          forma: (typeof PURCHASE_METHODS)[number];
          parcelas?: number;
          cartao_id?: string;
          data?: string;
          pessoa_id?: string;
        },
        ctx,
      ) => {
        await assertPerson(ctx, args.pessoa_id);
        const input = await loadBillCycleInput(ctx.userId, args.pessoa_id);
        if (!input) return { aviso: "Nenhum cartão encontrado: a simulação usa o ciclo da fatura." };
        const date = args.data ?? input.today;
        if (date < input.today) throw new McpRuleError("A simulação é para hoje ou uma data futura.");
        const credit = args.forma === "credito_a_vista" || args.forma === "credito_parcelado";
        if (args.forma === "credito_parcelado" && !args.parcelas) throw new McpRuleError("Informe parcelas (2 ou mais).");
        let cardId: string | null = null;
        if (credit) {
          if (args.cartao_id) {
            if (!input.cards.some((card) => card.accountId === args.cartao_id)) throw new McpRuleError("Cartão não encontrado.");
            cardId = args.cartao_id;
          } else if (input.cards.length === 1) {
            cardId = input.cards[0]!.accountId;
          } else {
            throw new McpRuleError(`Há ${input.cards.length} cartões: informe cartao_id (veja listar_pessoas_e_contas).`);
          }
        }
        const before = buildBillCycles(input);
        if (!before) return { aviso: "Não deu para calcular o ciclo da fatura." };
        const firstBillMonth = cardId ? billCycleKeyForPayment(before, { date, cardAccountId: cardId }) : null;
        const after = buildBillCycles(
          withSimulatedPurchase(input, {
            title: args.titulo,
            amount: args.valor,
            method: args.forma,
            installments: args.parcelas ?? 1,
            date,
            cardAccountId: cardId,
            firstBillMonth,
          }),
        );
        if (!after) return { aviso: "Não deu para calcular o ciclo da fatura." };
        const ciclos = after.cycles
          .filter((cycle) => cycle.money)
          .map((cycle) => {
            const base = before.cycles.find((c) => c.cycleKey === cycle.cycleKey);
            const antes = base?.money?.leftover ?? null;
            const depois = cycle.money!.leftover;
            return {
              fatura: cycle.cycleKey,
              vencimento: cycle.dueDate,
              sobraParaGastarAntes: antes,
              sobraParaGastarDepois: depois,
              diferenca: antes === null ? null : round(depois - antes),
            };
          });
        const tight = ciclos.filter((c) => c.sobraParaGastarDepois < 0).map((c) => c.fatura);
        return {
          simulacao: { titulo: externalText(args.titulo), valor: args.valor, forma: args.forma, parcelas: args.parcelas ?? 1, data: date },
          faturaDaCompra: firstBillMonth,
          ciclos,
          conclusao: tight.length
            ? `Fica negativo nas faturas ${tight.join(", ")}: faltaria dinheiro para pagar.`
            : "Cabe: nenhuma fatura fica negativa.",
          gravado: false,
        };
      },
    ),
  );
}
