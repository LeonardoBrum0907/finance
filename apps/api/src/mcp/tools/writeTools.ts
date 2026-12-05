import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { isTransactionOutflow, toLocalDateKey } from "@finance/shared";
import { env, isPluggyConfigured } from "../../env.js";
import { prisma } from "../../prisma.js";
import { markBillCyclePaid, unmarkBillCyclePaid } from "../../services/finance/billPaidMarks.js";
import {
  CommitmentRuleError,
  createCommitmentFromTransaction,
  createStandaloneCommitment,
  loadCommitmentForTransaction,
  restoreCommitment,
  trashCommitment,
  updateCommitment,
} from "../../services/finance/commitments.js";
import {
  createManualTransaction,
  editTransaction,
  isManualTransactionId,
  MANUAL_PREFIX,
  restoreTransaction,
  TRASH_RETENTION_DAYS,
  trashTransaction,
} from "../../services/finance/manualTransactions.js";
import { syncConnection } from "../../services/pluggy.js";
import { runSyncs, syncTargets } from "../domain/syncTargets.js";
import { issueConfirmation, verifyConfirmation } from "../domain/confirmationCode.js";
import { externalText } from "../domain/externalText.js";
import { registerFixedBillWriteTools } from "./fixedBillTools.js";
import {
  CHANGE,
  confirmationAlreadyUsed,
  CREATE,
  day,
  id,
  idempotencyKey,
  McpRuleError,
  REMOVE,
  SYNC,
  writer,
  type ToolContext,
  type WriteOutcome,
} from "../toolKit.js";

const MONTH = /^\d{4}-\d{2}$/;
const confirmationCode = z
  .string()
  .min(20)
  .max(2000)
  .optional()
  .describe("código devolvido pela prévia, depois que o usuário confirmou. Sem ele, a ferramenta só mostra a prévia.");

const title = (what: string) => z.string().trim().min(1).max(120).describe(what);
const optionalNote = z.string().max(500).nullable().optional().describe("observação; null apaga");

/** Prévia da exclusão (1º passo) ou confere o código (2º passo). */
async function confirmOrPreview(
  ctx: ToolContext,
  tool: string,
  targetId: string,
  code: string | undefined,
  preview: () => Promise<Record<string, unknown>>,
  execute: () => Promise<Record<string, unknown>>,
): Promise<WriteOutcome> {
  const target = { userId: ctx.userId, tool, targetId };
  if (!code) {
    const details = await preview();
    const issued = issueConfirmation(env.jwtSecret, target);
    return {
      outcome: "previa",
      targetId,
      response: {
        previa: details,
        codigo_confirmacao: issued.code,
        validoAte: issued.expiresAt.toISOString(),
        proximoPasso: `Mostre a prévia ao usuário. Se ele confirmar, chame ${tool} de novo com o mesmo id e este codigo_confirmacao.`,
      },
    };
  }
  const confirmationId = verifyConfirmation(env.jwtSecret, code, target);
  if (!confirmationId) {
    throw new McpRuleError("Código de confirmação inválido, vencido ou de outro item. Peça a prévia de novo.");
  }
  if (await confirmationAlreadyUsed(ctx.userId, confirmationId)) {
    throw new McpRuleError("Este código de confirmação já foi usado. Peça a prévia de novo.");
  }
  return { targetId, confirmationId, response: await execute() };
}

async function transactionSummary(userId: string, transactionId: string) {
  const tx = await prisma.transaction.findFirst({
    where: { id: transactionId, account: { connection: { person: { userId } } } },
    include: { account: { select: { name: true, type: true, connection: { select: { person: { select: { name: true } } } } } } },
  });
  if (!tx) throw new McpRuleError("Transação não encontrada.");
  return {
    tx,
    summary: {
      id: tx.id,
      data: toLocalDateKey(tx.date),
      tipo: isTransactionOutflow(tx.amount, tx.account.type) ? "saida" : "entrada",
      valor: Math.round(Math.abs(tx.amount) * 100) / 100,
      descricaoDoExtrato: externalText(tx.description),
      conta: tx.account.name,
      pessoa: tx.account.connection.person.name,
      manual: isManualTransactionId(tx.pluggyTransactionId),
    },
  };
}

async function commitmentSummary(userId: string, commitmentId: string) {
  const commitment = await prisma.paymentCommitment.findFirst({
    where: { id: commitmentId, userId },
    include: { installments: { select: { status: true } } },
  });
  if (!commitment) throw new McpRuleError("Compromisso não encontrado.");
  return {
    commitment,
    summary: {
      id: commitment.id,
      titulo: externalText(commitment.title),
      status: commitment.status,
      valorDaParcela: commitment.installmentAmount,
      parcelas: commitment.totalInstallments,
      pagas: commitment.installments.filter((i) => i.status === "paid").length,
      pendentes: commitment.installments.filter((i) => i.status === "pending").length,
      origem: commitment.source === "auto_detected" ? "detectado no cartão" : commitment.anchorTransactionId ? "de uma transação" : "avulso",
    },
  };
}

export function registerWriteTools(server: McpServer): void {
  registerFixedBillWriteTools(server);

  // ---------------------------------------------------------------- transações

  server.registerTool(
    "criar_transacao",
    {
      title: "Criar transação manual",
      description:
        "Lança uma transação manual (dinheiro, conta fora do Open Finance) na conta “Lançamentos manuais” da pessoa. Ela entra no painel e nos ciclos como as do banco.",
      inputSchema: {
        pessoa_id: id("da pessoa"),
        data: day("dia da transação"),
        descricao: title("descrição"),
        valor: z.number().positive().max(10_000_000).describe("valor positivo"),
        tipo: z.enum(["saida", "entrada"]),
        categoria: z.string().max(80).optional().describe("categoria (veja listar_categorias); padrão Outros"),
        observacao: optionalNote,
        chave_idempotencia: idempotencyKey,
      },
      annotations: CREATE,
    },
    writer(
      "criar_transacao",
      async (
        args: {
          pessoa_id: string;
          data: string;
          descricao: string;
          valor: number;
          tipo: "saida" | "entrada";
          categoria?: string;
          observacao?: string | null;
          chave_idempotencia?: string;
        },
        ctx,
      ) => {
        const transactionId = await createManualTransaction(ctx.userId, {
          personId: args.pessoa_id,
          date: args.data,
          description: args.descricao,
          amount: args.valor,
          kind: args.tipo,
          category: args.categoria,
          notes: args.observacao,
        });
        const { summary } = await transactionSummary(ctx.userId, transactionId);
        return { targetId: transactionId, response: { criada: summary } };
      },
    ),
  );

  server.registerTool(
    "editar_transacao",
    {
      title: "Editar transação",
      description:
        "Muda uma transação. Do banco: só categoria e observação (a sincronização reescreve o resto). Manual: também descrição, data, valor e tipo.",
      inputSchema: {
        id: id("da transação"),
        categoria: z.string().max(80).optional(),
        observacao: optionalNote,
        descricao: title("nova descrição (só manual)").optional(),
        data: day("novo dia (só manual)").optional(),
        valor: z.number().positive().max(10_000_000).optional().describe("novo valor (só manual)"),
        tipo: z.enum(["saida", "entrada"]).optional().describe("só manual"),
      },
      annotations: CHANGE,
    },
    writer(
      "editar_transacao",
      async (
        args: {
          id: string;
          categoria?: string;
          observacao?: string | null;
          descricao?: string;
          data?: string;
          valor?: number;
          tipo?: "saida" | "entrada";
        },
        ctx,
      ) => {
        await editTransaction(ctx.userId, args.id, {
          category: args.categoria,
          notes: args.observacao,
          description: args.descricao,
          date: args.data,
          amount: args.valor,
          kind: args.tipo,
        });
        const { summary } = await transactionSummary(ctx.userId, args.id);
        return { targetId: args.id, response: { editada: summary } };
      },
    ),
  );

  server.registerTool(
    "excluir_transacao",
    {
      title: "Excluir transação",
      description:
        "Em dois passos. Sem codigo_confirmacao devolve a prévia e o código; com o código, exclui. Manual vai para a lixeira (volta em até 30 dias); do banco fica oculta (a sincronização a traria de volta se fosse apagada). Uma por vez.",
      inputSchema: { id: id("da transação"), codigo_confirmacao: confirmationCode },
      annotations: REMOVE,
    },
    writer("excluir_transacao", async (args: { id: string; codigo_confirmacao?: string }, ctx) => {
      return confirmOrPreview(
        ctx,
        "excluir_transacao",
        args.id,
        args.codigo_confirmacao,
        async () => {
          const { tx, summary } = await transactionSummary(ctx.userId, args.id);
          if (tx.trashedAt) throw new McpRuleError("A transação já está na lixeira.");
          const commitment = await loadCommitmentForTransaction(ctx.userId, args.id);
          return {
            transacao: summary,
            oQueAcontece: summary.manual
              ? `Vai para a lixeira e some do app. Pode ser restaurada em até ${TRASH_RETENTION_DAYS} dias; depois é apagada de vez.`
              : "É do banco: fica oculta e some do app, mas não é apagada (a sincronização a traria de volta). Pode ser restaurada quando quiser.",
            ligadaAoCompromisso: commitment ? externalText(commitment.title) : null,
          };
        },
        async () => {
          const mode = await trashTransaction(ctx.userId, args.id);
          return { excluida: args.id, situacao: mode === "lixeira" ? "na lixeira" : "oculta (do banco)" };
        },
      );
    }),
  );

  server.registerTool(
    "restaurar_transacao",
    {
      title: "Restaurar transação",
      description: "Tira uma transação da lixeira (ou mostra de novo a do banco que foi ocultada).",
      inputSchema: { id: id("da transação (de listar_lixeira)") },
      annotations: CHANGE,
    },
    writer("restaurar_transacao", async (args: { id: string }, ctx) => {
      await restoreTransaction(ctx.userId, args.id);
      const { summary } = await transactionSummary(ctx.userId, args.id);
      return { targetId: args.id, response: { restaurada: summary } };
    }),
  );

  // ---------------------------------------------------------------- compromissos

  server.registerTool(
    "criar_compromisso",
    {
      title: "Criar compromisso",
      description:
        "Cria um compromisso parcelado. Com transacao_id, a transação é a 1ª parcela (já paga) e as outras vencem no mesmo dia dos meses seguintes. Sem transacao_id, é avulso: informe primeiro_vencimento, e todas as parcelas começam pendentes.",
      inputSchema: {
        titulo: title("o que é"),
        valor_parcela: z.number().positive().max(10_000_000),
        parcelas: z.number().int().min(1).max(120).describe("total de parcelas (de uma transação: 2 ou mais)"),
        transacao_id: id("da transação que é a 1ª parcela").optional(),
        primeiro_vencimento: day("vencimento da 1ª parcela (avulso)").optional(),
        favorecido: z.string().max(120).optional().describe("para quem paga; ajuda a achar as parcelas no extrato"),
        observacao: z.string().max(500).optional(),
        chave_idempotencia: idempotencyKey,
      },
      annotations: CREATE,
    },
    writer(
      "criar_compromisso",
      async (
        args: {
          titulo: string;
          valor_parcela: number;
          parcelas: number;
          transacao_id?: string;
          primeiro_vencimento?: string;
          favorecido?: string;
          observacao?: string;
          chave_idempotencia?: string;
        },
        ctx,
      ) => {
        if (args.transacao_id && args.primeiro_vencimento) {
          throw new McpRuleError("Use transacao_id ou primeiro_vencimento, não os dois.");
        }
        let created;
        if (args.transacao_id) {
          if (args.parcelas < 2) throw new McpRuleError("Compromisso de uma transação tem 2 parcelas ou mais.");
          try {
            created = await createCommitmentFromTransaction({
              userId: ctx.userId,
              transactionId: args.transacao_id,
              title: args.titulo,
              payeeName: args.favorecido,
              notes: args.observacao,
              installmentAmount: args.valor_parcela,
              totalInstallments: args.parcelas,
              totalAmount: Math.round(args.valor_parcela * args.parcelas * 100) / 100,
            });
          } catch (error) {
            // O serviço da tela usa Error comum para "não encontrada" e "já vinculada".
            if (error instanceof Error && !(error instanceof McpRuleError)) throw new McpRuleError(error.message);
            throw error;
          }
        } else {
          if (!args.primeiro_vencimento) throw new McpRuleError("Informe transacao_id ou primeiro_vencimento.");
          created = await createStandaloneCommitment({
            userId: ctx.userId,
            title: args.titulo,
            payeeName: args.favorecido,
            notes: args.observacao,
            installmentAmount: args.valor_parcela,
            totalInstallments: args.parcelas,
            firstDueDate: args.primeiro_vencimento,
          });
        }
        const { summary } = await commitmentSummary(ctx.userId, created.id);
        return { targetId: created.id, response: { criado: summary } };
      },
    ),
  );

  server.registerTool(
    "editar_compromisso",
    {
      title: "Editar compromisso",
      description:
        "Muda título, favorecido ou observação de um compromisso, ou o cancela (status cancelled: para de prever as parcelas, e a detecção do cartão não recria) ou reativa (active).",
      inputSchema: {
        id: id("do compromisso"),
        titulo: title("novo título").optional(),
        favorecido: z.string().max(120).nullable().optional(),
        observacao: optionalNote,
        status: z.enum(["active", "cancelled"]).optional().describe("cancelled = cancelar, active = reativar"),
      },
      annotations: CHANGE,
    },
    writer(
      "editar_compromisso",
      async (
        args: { id: string; titulo?: string; favorecido?: string | null; observacao?: string | null; status?: "active" | "cancelled" },
        ctx,
      ) => {
        const { commitment } = await commitmentSummary(ctx.userId, args.id);
        if (commitment.status === "trashed") throw new CommitmentRuleError("O compromisso está na lixeira. Restaure antes de editar.");
        if (args.titulo === undefined && args.favorecido === undefined && args.observacao === undefined && args.status === undefined) {
          throw new McpRuleError("Nada para mudar.");
        }
        await updateCommitment(ctx.userId, args.id, {
          title: args.titulo,
          payeeName: args.favorecido,
          notes: args.observacao,
          status: args.status,
        });
        const { summary } = await commitmentSummary(ctx.userId, args.id);
        return { targetId: args.id, response: { editado: summary } };
      },
    ),
  );

  server.registerTool(
    "excluir_compromisso",
    {
      title: "Excluir compromisso",
      description:
        "Em dois passos, como excluir_transacao. Manda o compromisso para a lixeira (volta em até 30 dias). Para só parar de prever as parcelas, prefira editar_compromisso com status cancelled.",
      inputSchema: { id: id("do compromisso"), codigo_confirmacao: confirmationCode },
      annotations: REMOVE,
    },
    writer("excluir_compromisso", async (args: { id: string; codigo_confirmacao?: string }, ctx) => {
      return confirmOrPreview(
        ctx,
        "excluir_compromisso",
        args.id,
        args.codigo_confirmacao,
        async () => {
          const { commitment, summary } = await commitmentSummary(ctx.userId, args.id);
          if (commitment.status === "trashed") throw new McpRuleError("O compromisso já está na lixeira.");
          return {
            compromisso: summary,
            oQueAcontece: `Vai para a lixeira: some de Compromissos e das previsões do ciclo. Pode ser restaurado em até ${TRASH_RETENTION_DAYS} dias. As transações ligadas não mudam.`,
          };
        },
        async () => {
          await trashCommitment(ctx.userId, args.id);
          return { excluido: args.id, situacao: "na lixeira" };
        },
      );
    }),
  );

  server.registerTool(
    "restaurar_compromisso",
    {
      title: "Restaurar compromisso",
      description: "Tira um compromisso da lixeira, com o status que ele tinha.",
      inputSchema: { id: id("do compromisso (de listar_lixeira)") },
      annotations: CHANGE,
    },
    writer("restaurar_compromisso", async (args: { id: string }, ctx) => {
      await restoreCommitment(ctx.userId, args.id);
      const { summary } = await commitmentSummary(ctx.userId, args.id);
      return { targetId: args.id, response: { restaurado: summary } };
    }),
  );

  // ---------------------------------------------------------------- faturas

  const billArgs = {
    fatura: z.string().regex(MONTH, "Use AAAA-MM.").describe("mês da fatura (AAAA-MM)"),
    pessoa_id: id("da pessoa (vazio = cartões de todos)").optional(),
  };

  async function assertPerson(ctx: ToolContext, personId: string | undefined) {
    if (!personId) return;
    const person = await prisma.person.findFirst({ where: { id: personId, userId: ctx.userId }, select: { id: true } });
    if (!person) throw new McpRuleError("Pessoa não encontrada.");
  }

  server.registerTool(
    "marcar_fatura_paga",
    {
      title: "Marcar fatura como paga",
      description:
        "Marca como pagas hoje as faturas do mês que o app ainda não viu pagas (pagamento por outro banco, parcial ou que a Pluggy não trouxe). Fecha o ciclo nesse dia.",
      inputSchema: billArgs,
      annotations: CHANGE,
    },
    writer("marcar_fatura_paga", async (args: { fatura: string; pessoa_id?: string }, ctx) => {
      await assertPerson(ctx, args.pessoa_id);
      const marked = await markBillCyclePaid(ctx.userId, args.fatura, args.pessoa_id);
      return {
        targetId: args.fatura,
        response: { fatura: args.fatura, faturasMarcadas: marked, aviso: marked === 0 ? "Nenhuma fatura em aberto nesse mês." : null },
      };
    }),
  );

  server.registerTool(
    "desmarcar_fatura_paga",
    {
      title: "Desmarcar fatura paga",
      description: "Desfaz a marcação manual de fatura paga do mês (o pagamento visto no extrato continua valendo).",
      inputSchema: billArgs,
      annotations: CHANGE,
    },
    writer("desmarcar_fatura_paga", async (args: { fatura: string; pessoa_id?: string }, ctx) => {
      await assertPerson(ctx, args.pessoa_id);
      const removed = await unmarkBillCyclePaid(ctx.userId, args.fatura, args.pessoa_id);
      return { targetId: args.fatura, response: { fatura: args.fatura, marcacoesDesfeitas: removed } };
    }),
  );

  server.registerTool(
    "sincronizar_contas",
    {
      title: "Sincronizar contas com o banco",
      description:
        "Busca agora na Pluggy saldos, faturas e extrato das contas ligadas ao Open Finance (o app já faz isso sozinho de tempos em tempos). Sem filtro, sincroniza todas as conexões do usuário; com pessoa_id, só as da pessoa; com conexao_id, só aquela. A conta de lançamentos manuais fica de fora. Conexão sincronizada há menos de 5 minutos é pulada. Pode levar alguns minutos.",
      inputSchema: {
        pessoa_id: id("da pessoa").optional(),
        conexao_id: id("da conexão com o banco (em listar_pessoas_e_contas)").optional(),
      },
      annotations: SYNC,
    },
    writer("sincronizar_contas", async (args: { pessoa_id?: string; conexao_id?: string }, ctx) => {
      if (!isPluggyConfigured()) throw new McpRuleError("A integração com a Pluggy não está configurada neste servidor.");
      await assertPerson(ctx, args.pessoa_id);
      const connections = await prisma.bankConnection.findMany({
        where: { person: { userId: ctx.userId } },
        select: { id: true, personId: true, pluggyItemId: true, connectorName: true, lastSyncedAt: true },
        orderBy: { createdAt: "asc" },
      });
      const targets = syncTargets(connections, { personId: args.pessoa_id, connectionId: args.conexao_id }, MANUAL_PREFIX);
      const reports = await runSyncs(targets, syncConnection, (connectionId, error) =>
        console.error("[mcp] falha ao sincronizar conexão", connectionId, error),
      );
      const after = await prisma.bankConnection.findMany({
        where: { id: { in: targets.map((target) => target.id) } },
        select: { id: true, status: true, lastSyncedAt: true },
      });
      const byId = new Map(after.map((row) => [row.id, row]));
      return {
        targetId: args.conexao_id ?? args.pessoa_id ?? null,
        response: {
          conexoes: reports.map((report) => ({
            ...report,
            banco: externalText(report.banco),
            situacao: byId.get(report.conexaoId)?.status ?? null,
            ultimaSincronizacao: byId.get(report.conexaoId)?.lastSyncedAt?.toISOString() ?? null,
          })),
        },
      };
    }),
  );
}
