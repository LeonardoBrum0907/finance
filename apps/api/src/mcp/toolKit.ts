import type { Prisma } from "@prisma/client";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { BillMonthFormatError } from "../services/finance/billPaidMarks.js";
import { CommitmentRuleError } from "../services/finance/commitments.js";
import { InvalidPersonError } from "../services/finance/queries.js";
import {
  purgeExpiredTrash,
  TransactionNotFoundError,
  TransactionRuleError,
} from "../services/finance/manualTransactions.js";
import { SCOPE_READ, SCOPE_WRITE, userIdOf } from "./oauth/provider.js";
import { SyncTargetError } from "./domain/syncTargets.js";
import { FixedBillArgsError } from "./domain/fixedBill.js";
import { RecurringBillNotFoundError } from "../services/finance/recurringBills.js";

export const WRITES_PER_HOUR = 60;

/** Erro que a IA pode ler e corrigir (dado inválido, regra do app). */
export class McpRuleError extends Error {}

const RULE_ERRORS = [
  McpRuleError,
  TransactionRuleError,
  TransactionNotFoundError,
  CommitmentRuleError,
  BillMonthFormatError,
  InvalidPersonError,
  SyncTargetError,
  FixedBillArgsError,
  RecurringBillNotFoundError,
];

export const READ = { readOnlyHint: true, openWorldHint: false } as const;
export const CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
export const CHANGE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
/** Grava e fala com um serviço de fora (a Pluggy). */
export const SYNC = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
export const REMOVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

export const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const day = (what: string) => z.string().regex(DAY, "Use AAAA-MM-DD.").describe(what);
export const id = (what: string) => z.string().min(1).max(64).describe(`id ${what} (de uma listagem; nunca invente)`);
export const idempotencyKey = z
  .string()
  .min(8)
  .max(80)
  .describe("chave de idempotência: um texto único por criação (ex.: um UUID). Repetir a mesma chave devolve o que já foi criado, sem duplicar.");

export type ToolExtra = { authInfo?: AuthInfo };

export interface ToolContext {
  userId: string;
  clientId: string | null;
}

export function contextOf(extra: ToolExtra, scope: string): ToolContext {
  const auth = extra.authInfo;
  if (!auth?.scopes.includes(scope)) {
    throw new McpRuleError(
      scope === SCOPE_WRITE
        ? "Esta conexão só tem leitura. Para lançar, conecte de novo marcando “Também pode lançar e mudar dados”."
        : "Conexão sem permissão de leitura.",
    );
  }
  return { userId: userIdOf(auth), clientId: auth.clientId ?? null };
}

function isRuleError(error: unknown): error is Error {
  return RULE_ERRORS.some((kind) => error instanceof kind);
}

function text(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value ?? { ok: true }) }] };
}

function failure(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

/**
 * Ferramenta de leitura: confere o escopo, roda e devolve JSON. Erro de regra vira texto legível.
 * @example server.registerTool("listar_categorias", {...}, reader(() => ({ categorias })))
 */
export function reader<A>(run: (args: A, ctx: ToolContext) => Promise<unknown> | unknown) {
  return async (args: A, extra: ToolExtra): Promise<CallToolResult> => {
    try {
      return text(await run(args, contextOf(extra, SCOPE_READ)));
    } catch (error) {
      if (isRuleError(error)) return failure(error.message);
      console.error("[mcp] erro inesperado", error);
      return failure("Erro inesperado no servidor.");
    }
  };
}

export interface WriteOutcome {
  /** O que volta para a IA (e fica no registro). */
  response: unknown;
  targetId?: string | null;
  /** "previa" para o primeiro passo da exclusão (não conta no limite). */
  outcome?: "ok" | "previa";
  /** Id do código de confirmação usado, para não valer duas vezes. */
  confirmationId?: string;
}

type WriteArgs = { chave_idempotencia?: string };

function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

async function audit(
  ctx: ToolContext,
  tool: string,
  data: { outcome: string; targetId?: string | null; idempotencyKey?: string | null; args?: unknown; response?: unknown },
): Promise<void> {
  await prisma.mcpAuditLog.create({
    data: {
      userId: ctx.userId,
      clientId: ctx.clientId,
      tool,
      outcome: data.outcome,
      targetId: data.targetId ?? null,
      idempotencyKey: data.idempotencyKey ?? null,
      args: data.args === undefined ? undefined : json(data.args),
      response: data.response === undefined ? undefined : json(data.response),
    },
  });
}

async function previousCreation(ctx: ToolContext, tool: string, key: string): Promise<CallToolResult | null> {
  const row = await prisma.mcpAuditLog.findUnique({
    where: { userId_idempotencyKey: { userId: ctx.userId, idempotencyKey: key } },
  });
  if (!row) return null;
  if (row.tool !== tool) return failure("Esta chave de idempotência já foi usada em outra ferramenta. Gere outra.");
  return text({ jaCriado: true, ...(row.response as object) });
}

/** Já existe exclusão registrada com este código? (o código vale uma vez só) */
export async function confirmationAlreadyUsed(userId: string, confirmationId: string): Promise<boolean> {
  const row = await prisma.mcpAuditLog.findFirst({
    where: { userId, outcome: "ok", args: { path: ["confirmacao"], equals: confirmationId } },
    select: { id: true },
  });
  return row !== null;
}

/**
 * Ferramenta que grava. Confere o escopo de escrita, respeita a chave de idempotência, aplica o
 * limite de escritas por hora e registra tudo (feitas, prévias e recusadas) no McpAuditLog.
 */
export function writer<A extends object>(tool: string, run: (args: A, ctx: ToolContext) => Promise<WriteOutcome>) {
  return async (args: A, extra: ToolExtra): Promise<CallToolResult> => {
    let ctx: ToolContext;
    try {
      ctx = contextOf(extra, SCOPE_WRITE);
    } catch (error) {
      return failure(error instanceof Error ? error.message : "Sem permissão.");
    }
    const key = (args as WriteArgs).chave_idempotencia ?? null;
    try {
      if (key) {
        const previous = await previousCreation(ctx, tool, key);
        if (previous) return previous;
      }
      const since = new Date(Date.now() - 60 * 60 * 1000);
      const recent = await prisma.mcpAuditLog.count({
        where: { userId: ctx.userId, outcome: "ok", createdAt: { gte: since } },
      });
      if (recent >= WRITES_PER_HOUR) {
        await audit(ctx, tool, { outcome: "limite", args });
        return failure(`Limite de ${WRITES_PER_HOUR} alterações por hora atingido. Espere um pouco ou faça pela tela do app.`);
      }
      await purgeExpiredTrash(ctx.userId);

      const result = await run(args, ctx);
      const outcome = result.outcome ?? "ok";
      await audit(ctx, tool, {
        outcome,
        targetId: result.targetId,
        idempotencyKey: outcome === "ok" ? key : null,
        args: result.confirmationId ? { ...args, codigo_confirmacao: undefined, confirmacao: result.confirmationId } : args,
        response: result.response,
      });
      return text(result.response);
    } catch (error) {
      if ((error as { code?: string }).code === "P2002" && key) {
        // Dois pedidos com a mesma chave ao mesmo tempo: o outro gravou primeiro.
        const previous = await previousCreation(ctx, tool, key).catch(() => null);
        if (previous) return previous;
      }
      if (isRuleError(error)) {
        await audit(ctx, tool, { outcome: "recusada", args, response: { erro: error.message } }).catch(() => undefined);
        return failure(error.message);
      }
      console.error("[mcp] erro inesperado", error);
      await audit(ctx, tool, { outcome: "erro", args }).catch(() => undefined);
      return failure("Erro inesperado no servidor.");
    }
  };
}
