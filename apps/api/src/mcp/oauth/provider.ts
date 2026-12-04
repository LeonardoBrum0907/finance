import { createHmac, randomBytes } from "node:crypto";
import type { Response } from "express";
import type { Prisma } from "@prisma/client";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import { AccessDeniedError, InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { OAuthClientInformationFull, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { verifyPassword } from "../../auth.js";
import { env } from "../../env.js";
import { prisma } from "../../prisma.js";
import { AuthorizationCodes } from "../domain/authorizationCodes.js";
import { LoginAttempts } from "../domain/loginAttempts.js";
import { renderLoginPage } from "./loginPage.js";

export const SCOPE_READ = "finance:read";
export const SCOPE_WRITE = "finance:write";
export const SUPPORTED_SCOPES = [SCOPE_READ, SCOPE_WRITE];

const ACCESS_TTL_SEC = 60 * 60;
const REFRESH_TTL_SEC = 30 * 24 * 60 * 60;

type LoginForm = { decision?: unknown; email?: unknown; password?: unknown; allow_write?: unknown };

/** userId que a chave carrega; toda ferramenta filtra por ele. */
export function userIdOf(auth: AuthInfo | undefined): string {
  const userId = auth?.extra?.userId;
  if (typeof userId !== "string" || !userId) throw new InvalidTokenError("Chave sem usuário.");
  return userId;
}

// O form-action do CSP vale também para o redirecionamento que vem depois do envio: sem a origem
// do retorno (já conferida pelo SDK contra o cadastro do cliente), o navegador barra a volta ao app.
// Endereço de app nativo (cursor://...) não tem origem, então vai só o esquema.
export function redirectSource(redirectUri: string): string {
  const url = new URL(redirectUri);
  return url.origin === "null" ? url.protocol : url.origin;
}

/**
 * Escopos da chave: leitura sempre; escrita só se a pessoa marcou a caixa e o app pediu escrita
 * (ou não pediu escopo nenhum).
 */
export function grantedScopes(requested: string[] | undefined, allowWrite: boolean): string[] {
  const asked = requested?.length ? requested : SUPPORTED_SCOPES;
  return allowWrite && asked.includes(SCOPE_WRITE) ? [SCOPE_READ, SCOPE_WRITE] : [SCOPE_READ];
}

function hashToken(token: string): string {
  return createHmac("sha256", env.jwtSecret).update(`mcp:${token}`).digest("hex");
}

/** OAuth 2.1 do MCP com login por usuário (e-mail e senha do Finance). Porte do Gestão de Manutenção. */
export class FinanceOAuthProvider implements OAuthServerProvider {
  private readonly codes = new AuthorizationCodes();
  private readonly attempts = new LoginAttempts();

  get clientsStore(): OAuthRegisteredClientsStore {
    return {
      getClient: async (clientId) => {
        const row = await prisma.mcpClient.findUnique({ where: { id: clientId }, select: { data: true } });
        return (row?.data as OAuthClientInformationFull | undefined) ?? undefined;
      },
      registerClient: async (client) => {
        const full = client as OAuthClientInformationFull;
        await prisma.mcpClient.create({ data: { id: full.client_id, data: full as unknown as Prisma.InputJsonValue } });
        return full;
      },
    };
  }

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    const request = res.req;
    const form: LoginForm = request.method === "POST" && request.body && typeof request.body === "object" ? request.body : {};
    const email = typeof form.email === "string" ? form.email.trim() : "";
    const allowWrite = form.allow_write === "yes";
    if (form.decision === "deny") throw new AccessDeniedError("A conexão foi cancelada.");
    if (form.decision !== "allow") {
      this.page(res, client, params, null, email, false);
      return;
    }

    const now = Date.now();
    const keys = [`email:${email.toLowerCase()}`, `ip:${request.ip ?? "?"}`];
    const locked = Math.max(...keys.map((key) => this.attempts.lockedFor(key, now)));
    if (locked) {
      this.page(res, client, params, `Muitas tentativas erradas. Tente de novo em ${Math.ceil(locked / 60_000)} minutos.`, email, allowWrite);
      return;
    }
    const password = typeof form.password === "string" ? form.password : "";
    const user = email
      ? await prisma.user.findFirst({
          where: { email: { equals: email, mode: "insensitive" } },
          select: { id: true, passwordHash: true },
        })
      : null;
    const valid = user && password ? await verifyPassword(user.passwordHash, password).catch(() => false) : false;
    if (!user || !valid) {
      for (const key of keys) this.attempts.fail(key, now);
      this.page(res, client, params, "E-mail ou senha não conferem.", email, allowWrite);
      return;
    }
    for (const key of keys) this.attempts.succeed(key);

    const code = this.codes.issue(
      {
        clientId: client.client_id,
        userId: user.id,
        codeChallenge: params.codeChallenge,
        redirectUri: params.redirectUri,
        scopes: grantedScopes(params.scopes, allowWrite),
        resource: params.resource?.href ?? null,
      },
      now,
    );
    const target = new URL(params.redirectUri);
    target.searchParams.set("code", code);
    if (params.state !== undefined) target.searchParams.set("state", params.state);
    res.redirect(302, target.href);
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, authorizationCode: string): Promise<string> {
    const entry = this.codes.peek(authorizationCode, client.client_id, Date.now());
    if (!entry) throw new InvalidGrantError("Código inválido ou vencido.");
    return entry.codeChallenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
  ): Promise<OAuthTokens> {
    const entry = this.codes.take(authorizationCode, client.client_id, Date.now());
    if (!entry) throw new InvalidGrantError("Código inválido ou vencido.");
    if (redirectUri !== undefined && redirectUri !== entry.redirectUri) {
      throw new InvalidGrantError("Endereço de retorno diferente do usado no login.");
    }
    return this.issueTokens(client.client_id, entry.userId, entry.scopes);
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string, scopes?: string[]): Promise<OAuthTokens> {
    const hash = hashToken(refreshToken);
    const stored = await prisma.mcpToken.findUnique({ where: { tokenHash: hash } });
    if (!stored || stored.kind !== "refresh" || stored.clientId !== client.client_id || stored.expiresAt <= new Date()) {
      throw new InvalidGrantError("Renovação inválida ou vencida.");
    }
    // Uso único, mesmo com dois pedidos ao mesmo tempo: só quem apagou a linha segue.
    const taken = await prisma.mcpToken.deleteMany({ where: { tokenHash: hash } });
    if (taken.count === 0) throw new InvalidGrantError("Renovação já usada.");
    const granted = scopes?.length ? scopes.filter((scope) => stored.scopes.includes(scope)) : stored.scopes;
    return this.issueTokens(client.client_id, stored.userId, granted);
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const stored = await prisma.mcpToken.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!stored || stored.kind !== "access" || stored.expiresAt <= new Date()) {
      throw new InvalidTokenError("Chave inválida ou vencida.");
    }
    return {
      token,
      clientId: stored.clientId,
      scopes: stored.scopes,
      expiresAt: Math.floor(stored.expiresAt.getTime() / 1000),
      extra: { userId: stored.userId },
    };
  }

  async revokeToken(client: OAuthClientInformationFull, request: { token: string }): Promise<void> {
    await prisma.mcpToken.deleteMany({ where: { tokenHash: hashToken(request.token), clientId: client.client_id } });
  }

  private async issueTokens(clientId: string, userId: string, scopes: string[]): Promise<OAuthTokens> {
    const now = Date.now();
    const access = randomBytes(32).toString("hex");
    const refresh = randomBytes(32).toString("hex");
    await prisma.mcpToken.createMany({
      data: [
        { tokenHash: hashToken(access), clientId, userId, kind: "access", scopes, expiresAt: new Date(now + ACCESS_TTL_SEC * 1000) },
        { tokenHash: hashToken(refresh), clientId, userId, kind: "refresh", scopes, expiresAt: new Date(now + REFRESH_TTL_SEC * 1000) },
      ],
    });
    void prisma.mcpToken.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }).catch(() => undefined);
    return {
      access_token: access,
      token_type: "bearer",
      expires_in: ACCESS_TTL_SEC,
      refresh_token: refresh,
      scope: scopes.join(" "),
    };
  }

  private page(
    res: Response,
    client: OAuthClientInformationFull,
    params: AuthorizationParams,
    error: string | null,
    email: string,
    allowWrite: boolean,
  ): void {
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${redirectSource(params.redirectUri)}; frame-ancestors 'none'`,
    );
    res.status(error ? 400 : 200).type("html").send(
      renderLoginPage({
        clientName: client.client_name?.trim() || "um app de IA",
        error,
        email,
        allowWrite,
        hidden: {
          client_id: client.client_id,
          redirect_uri: params.redirectUri,
          response_type: "code",
          code_challenge: params.codeChallenge,
          code_challenge_method: "S256",
          scope: params.scopes?.length ? params.scopes.join(" ") : undefined,
          state: params.state,
          resource: params.resource?.href,
        },
      }),
    );
  }
}
