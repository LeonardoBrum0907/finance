import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { FINE_GRAINED_CATEGORIES, RECURRING_BILL_STATUSES, type RecurringBillStatus } from "@finance/shared";
import { prisma } from "../../prisma.js";
import { createRecurringBillFromTransaction } from "../../services/finance/recurringBillFromTransaction.js";
import { listRecurringBills, updateRecurringBill } from "../../services/finance/recurringBills.js";
import { FIXED_BILL_KINDS, fixedBillChanges, fixedBillSummary, type EditFixedBillArgs } from "../domain/fixedBill.js";
import { CHANGE, CREATE, id, idempotencyKey, McpRuleError, READ, reader, writer, type ToolContext } from "../toolKit.js";

// Conta fixa (RecurringBill): cobrança que se repete todo mês (assinatura, luz, internet).
// Não é compromisso: compromisso tem número de parcelas e acaba.

const STATUS_HELP = "active = ativa, inactive = parou de cobrar, dismissed = não é conta fixa (some da lista e a detecção não a recria)";
const kind = z.enum(Object.keys(FIXED_BILL_KINDS) as [keyof typeof FIXED_BILL_KINDS, ...(keyof typeof FIXED_BILL_KINDS)[]]);
const category = z
  .string()
  .max(80)
  .refine((value) => (FINE_GRAINED_CATEGORIES as readonly string[]).includes(value), "Categoria desconhecida: veja listar_categorias.");

async function loadBill(ctx: ToolContext, billId: string) {
  const [bill] = await listRecurringBills(ctx.userId, { status: RECURRING_BILL_STATUSES.join(",") }).then((bills) =>
    bills.filter((item) => item.id === billId),
  );
  if (!bill) throw new McpRuleError("Conta fixa não encontrada.");
  return bill;
}

async function assertPerson(ctx: ToolContext, personId: string | undefined) {
  if (!personId) return;
  const person = await prisma.person.findFirst({ where: { id: personId, userId: ctx.userId }, select: { id: true } });
  if (!person) throw new McpRuleError("Pessoa não encontrada.");
}

export function registerFixedBillReadTools(server: McpServer): void {
  server.registerTool(
    "listar_contas_fixas",
    {
      title: "Listar contas fixas",
      description:
        "Contas que se repetem todo mês (assinaturas, luz, internet), detectadas no extrato ou marcadas pelo usuário, com valor, dia, próximo vencimento e se o valor ou o dia foram editados à mão. Padrão: ativas e inativas.",
      inputSchema: {
        status: z.enum(RECURRING_BILL_STATUSES).optional().describe(STATUS_HELP),
        pessoa_id: id("da pessoa").optional(),
      },
      annotations: READ,
    },
    reader(async (args: { status?: RecurringBillStatus; pessoa_id?: string }, ctx) => {
      await assertPerson(ctx, args.pessoa_id);
      const bills = await listRecurringBills(ctx.userId, { personId: args.pessoa_id, status: args.status });
      const items = bills.map(fixedBillSummary);
      const active = items.filter((item) => item.status === "active");
      return {
        totalMensalAtivas: Math.round(active.reduce((sum, item) => sum + item.valor, 0) * 100) / 100,
        contasFixas: items,
      };
    }),
  );
}

export function registerFixedBillWriteTools(server: McpServer): void {
  server.registerTool(
    "criar_conta_fixa",
    {
      title: "Criar conta fixa",
      description:
        "Marca a cobrança de uma transação como conta fixa (o “Tornar conta fixa” do app): ela passa a ser prevista todo mês no mesmo dia. O valor é o total do mês com a mesma descrição na mesma conta; essa cobrança conta como paga. Se a conta fixa já existia (até dispensada), é reativada. Só saída de dinheiro.",
      inputSchema: {
        transacao_id: id("da transação (de listar_transacoes)"),
        chave_idempotencia: idempotencyKey,
      },
      annotations: CREATE,
    },
    writer("criar_conta_fixa", async (args: { transacao_id: string; chave_idempotencia?: string }, ctx) => {
      let created;
      try {
        created = await createRecurringBillFromTransaction(ctx.userId, args.transacao_id);
      } catch (error) {
        // "Transação não encontrada" e "só saída vira conta fixa" vêm como Error do serviço da tela.
        if (error instanceof Error && ["TransactionNotFoundForBillError", "TransactionNotBillableError"].includes(error.name)) {
          throw new McpRuleError(error.message);
        }
        throw error;
      }
      return { targetId: created.id, response: { criada: fixedBillSummary(await loadBill(ctx, created.id)) } };
    }),
  );

  server.registerTool(
    "editar_conta_fixa",
    {
      title: "Editar conta fixa",
      description:
        "Muda uma conta fixa. Valor e dia editados aqui valem sobre o extrato (a sincronização não os muda mais) até voltar_a_seguir_extrato. status: dismissed tira da lista (“não é conta fixa”), active reativa.",
      inputSchema: {
        id: id("da conta fixa (de listar_contas_fixas)"),
        titulo: z.string().trim().min(1).max(120).optional().describe("nome da conta"),
        apelido: z.string().trim().max(60).nullable().optional().describe("nome amigável; null apaga"),
        tipo: kind.nullable().optional().describe("assinatura (dá para cortar) ou essencial; null apaga"),
        categoria: category.nullable().optional().describe("categoria (veja listar_categorias); null apaga"),
        favorecido: z.string().max(120).nullable().optional(),
        valor: z.number().positive().max(10_000_000).optional().describe("valor previsto por mês"),
        dia: z.number().int().min(1).max(31).optional().describe("dia do vencimento"),
        status: z.enum(RECURRING_BILL_STATUSES).optional().describe(STATUS_HELP),
        voltar_a_seguir_extrato: z
          .literal(true)
          .optional()
          .describe("true desfaz a edição de valor e dia: volta a seguir o extrato"),
      },
      annotations: CHANGE,
    },
    writer("editar_conta_fixa", async (args: EditFixedBillArgs & { id: string }, ctx) => {
      const changes = fixedBillChanges(args);
      await loadBill(ctx, args.id);
      await updateRecurringBill(ctx.userId, args.id, changes);
      return { targetId: args.id, response: { editada: fixedBillSummary(await loadBill(ctx, args.id)) } };
    }),
  );
}
