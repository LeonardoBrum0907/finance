import express, { type Request, type Response } from "express";
import type { FastifyInstance } from "fastify";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { getOAuthProtectedResourceMetadataUrl, mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { env } from "../env.js";
import { MCP_INSTRUCTIONS } from "./instructions.js";
import { FinanceOAuthProvider, SCOPE_READ, SCOPE_WRITE, SUPPORTED_SCOPES } from "./oauth/provider.js";
import { registerReadTools } from "./tools/readTools.js";
import { registerWriteTools } from "./tools/writeTools.js";

/** Caminhos que vão para o Express do MCP; o resto segue no Fastify. */
const MCP_PATH = /^\/(mcp|authorize|token|register|revoke|\.well-known\/oauth-[a-z-]+)(\/|\?|$)/;

// Atrás do nginx e do Traefik o IP do cliente vem em X-Forwarded-For (trust proxy ligado);
// os avisos do limitador do SDK sobre esses cabeçalhos só poluem o log.
const RATE_LIMIT = { validate: { trustProxy: false, xForwardedForHeader: false, forwardedHeader: false } };

export function isMcpPath(url: string): boolean {
  return MCP_PATH.test(url);
}

/** Monta o app Express do MCP: rotas do OAuth do SDK e /mcp protegido pela chave Bearer. */
export function createMcpApp(): express.Express {
  const provider = new FinanceOAuthProvider();
  const issuerUrl = new URL(env.mcp.publicUrl);
  const mcpUrl = new URL("/mcp", issuerUrl);

  const app = express();
  app.set("trust proxy", true);
  app.disable("x-powered-by");

  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl,
      resourceServerUrl: mcpUrl,
      resourceName: "Finance",
      scopesSupported: SUPPORTED_SCOPES,
      authorizationOptions: { rateLimit: RATE_LIMIT },
      tokenOptions: { rateLimit: RATE_LIMIT },
      revocationOptions: { rateLimit: RATE_LIMIT },
      // O conector guarda o segredo uma vez só; se vencesse, pararia sem aviso depois de 30 dias.
      clientRegistrationOptions: { rateLimit: RATE_LIMIT, clientSecretExpirySeconds: 0 },
    }),
  );

  const router = express.Router();
  router.use(
    requireBearerAuth({
      verifier: provider,
      requiredScopes: [SCOPE_READ],
      resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
    }),
  );
  router.use(express.json({ limit: "1mb" }));
  router.all("/", async (req: Request, res: Response) => {
    // Sem sessão no servidor: cada pedido monta o servidor MCP, responde em JSON e acaba.
    if (req.method !== "POST") {
      res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Use POST." }, id: null });
      return;
    }
    const server = new McpServer({ name: "finance", version: "0.1.0" }, { instructions: MCP_INSTRUCTIONS });
    registerReadTools(server);
    // Quem só tem leitura nem vê as ferramentas que gravam (e elas conferem o escopo de novo).
    if (req.auth?.scopes.includes(SCOPE_WRITE)) registerWriteTools(server);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("[mcp] falha no pedido", error);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Erro inesperado." }, id: null });
      }
    }
  });
  app.use("/mcp", router);
  return app;
}

/**
 * Liga o MCP no Fastify: um hook onRequest entrega os caminhos do MCP e do OAuth ao Express
 * (reply.hijack), antes de o Fastify ler o corpo. Desligado sem MCP_ENABLED=true.
 */
export function mountMcp(app: FastifyInstance): void {
  if (!env.mcp.enabled) {
    app.log.info("MCP desligado (MCP_ENABLED não é true)");
    return;
  }
  attachMcpHook(app, createMcpApp());
  app.log.info({ publicUrl: env.mcp.publicUrl }, "MCP ligado em /mcp");
}

/** Hook que entrega os caminhos do MCP ao app Express; separado para o teste. */
export function attachMcpHook(app: FastifyInstance, mcpApp: express.Express): void {
  app.addHook("onRequest", (request, reply, done) => {
    if (!isMcpPath(request.raw.url ?? "")) {
      done();
      return;
    }
    reply.hijack();
    mcpApp(request.raw as Request, reply.raw as Response);
  });
}
