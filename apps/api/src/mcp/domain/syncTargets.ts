/**
 * Quais conexões a ferramenta sincronizar_contas deve sincronizar, e como relatar o resultado
 * sem ids da Pluggy nem a mensagem crua do erro.
 */

/** Conexão sincronizada há menos que isto não é chamada de novo: poupa a Pluggy. */
export const SYNC_COOLDOWN_MS = 5 * 60 * 1000;

export interface SyncCandidate {
  id: string;
  personId: string;
  pluggyItemId: string;
  connectorName: string | null;
  lastSyncedAt: Date | null;
}

export interface SyncFilter {
  personId?: string;
  connectionId?: string;
}

export interface SyncReport {
  conexaoId: string;
  banco: string | null;
  resultado: "sincronizada" | "pulada" | "falhou";
  motivo: string | null;
}

export class SyncTargetError extends Error {}

/**
 * Conexões do usuário que entram na sincronização: as da Pluggy (a manual fica de fora),
 * filtradas por pessoa ou por conexão.
 *
 * @example syncTargets(conexoes, { personId: "p1" }) // conexões da Pluggy da pessoa p1
 */
export function syncTargets(all: SyncCandidate[], filter: SyncFilter, manualPrefix: string): SyncCandidate[] {
  const bank = all.filter((connection) => !connection.pluggyItemId.startsWith(manualPrefix));
  if (filter.connectionId) {
    const wanted = all.find((connection) => connection.id === filter.connectionId);
    if (!wanted) throw new SyncTargetError("Conexão não encontrada. Veja os ids em listar_pessoas_e_contas.");
    if (wanted.pluggyItemId.startsWith(manualPrefix)) {
      throw new SyncTargetError("A conta de lançamentos manuais não tem banco para sincronizar.");
    }
    if (filter.personId && wanted.personId !== filter.personId) {
      throw new SyncTargetError("Essa conexão não é da pessoa informada.");
    }
    return [wanted];
  }
  const chosen = filter.personId ? bank.filter((connection) => connection.personId === filter.personId) : bank;
  if (chosen.length === 0) throw new SyncTargetError("Nenhuma conta de banco ligada para sincronizar.");
  return chosen;
}

/**
 * Sincroniza uma conexão por vez. Pula a que foi sincronizada há poucos minutos e não deixa a
 * falha de uma parar as outras.
 */
export async function runSyncs(
  targets: SyncCandidate[],
  sync: (connectionId: string) => Promise<void>,
  onError: (connectionId: string, error: unknown) => void,
  now = Date.now(),
): Promise<SyncReport[]> {
  const reports: SyncReport[] = [];
  for (const target of targets) {
    const base = { conexaoId: target.id, banco: target.connectorName };
    if (target.lastSyncedAt && now - target.lastSyncedAt.getTime() < SYNC_COOLDOWN_MS) {
      reports.push({ ...base, resultado: "pulada", motivo: "Sincronizada há menos de 5 minutos." });
      continue;
    }
    try {
      await sync(target.id);
      reports.push({ ...base, resultado: "sincronizada", motivo: null });
    } catch (error) {
      onError(target.id, error);
      reports.push({
        ...base,
        resultado: "falhou",
        motivo: "O banco ou a Pluggy não responderam. Tente mais tarde ou pelo app; se repetir, pode ser preciso reconectar o banco.",
      });
    }
  }
  return reports;
}
