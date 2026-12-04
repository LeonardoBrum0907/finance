import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";

export const CONFIRMATION_TTL_SECONDS = 5 * 60;
const AUDIENCE = "finance-mcp-confirmacao";

export interface ConfirmationTarget {
  userId: string;
  /** Ferramenta que vai usar o código (excluir_transacao ou excluir_compromisso). */
  tool: string;
  /** Um id só: não há exclusão em lote. */
  targetId: string;
}

export interface IssuedConfirmation {
  code: string;
  expiresAt: Date;
}

/**
 * Código da exclusão em dois passos: a prévia devolve o código, e só ele (do mesmo usuário,
 * para a mesma ferramenta e o mesmo item, em até 5 minutos) libera a exclusão.
 *
 * @example issueConfirmation(secret, { userId, tool: "excluir_transacao", targetId: "clx1" })
 */
export function issueConfirmation(secret: string, target: ConfirmationTarget, now = Date.now()): IssuedConfirmation {
  const iat = Math.floor(now / 1000);
  const code = jwt.sign(
    { sub: target.userId, tool: target.tool, target: target.targetId, iat },
    secret,
    { audience: AUDIENCE, expiresIn: CONFIRMATION_TTL_SECONDS, jwtid: randomUUID() },
  );
  return { code, expiresAt: new Date((iat + CONFIRMATION_TTL_SECONDS) * 1000) };
}

/**
 * Confere o código e devolve o id dele (jti), para a exclusão ser registrada e o código não
 * servir duas vezes. Devolve null se o código não vale para este pedido.
 */
export function verifyConfirmation(
  secret: string,
  code: string,
  target: ConfirmationTarget,
  now = Date.now(),
): string | null {
  try {
    const payload = jwt.verify(code, secret, {
      audience: AUDIENCE,
      clockTimestamp: Math.floor(now / 1000),
    }) as jwt.JwtPayload;
    if (payload.sub !== target.userId || payload.tool !== target.tool || payload.target !== target.targetId) {
      return null;
    }
    return typeof payload.jti === "string" ? payload.jti : null;
  } catch {
    return null;
  }
}
