import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runSyncs, SYNC_COOLDOWN_MS, syncTargets, SyncTargetError, type SyncCandidate } from "./syncTargets.js";

const MANUAL = "manual:";
const now = Date.UTC(2026, 11, 4, 12);
const conn = (id: string, personId: string, extra: Partial<SyncCandidate> = {}): SyncCandidate => ({
  id,
  personId,
  pluggyItemId: `item-${id}`,
  connectorName: `Banco ${id}`,
  lastSyncedAt: null,
  ...extra,
});
const all = [conn("a", "p1"), conn("b", "p2"), conn("m", "p1", { pluggyItemId: "manual:p1" })];

describe("syncTargets", () => {
  it("sem filtro pega todas as conexões do banco e deixa a manual de fora", () => {
    assert.deepEqual(syncTargets(all, {}, MANUAL).map((c) => c.id), ["a", "b"]);
  });

  it("filtra por pessoa e por conexão", () => {
    assert.deepEqual(syncTargets(all, { personId: "p2" }, MANUAL).map((c) => c.id), ["b"]);
    assert.deepEqual(syncTargets(all, { connectionId: "a" }, MANUAL).map((c) => c.id), ["a"]);
  });

  it("recusa conexão manual, de outra pessoa, desconhecida ou lista vazia", () => {
    assert.throws(() => syncTargets(all, { connectionId: "m" }, MANUAL), SyncTargetError);
    assert.throws(() => syncTargets(all, { connectionId: "a", personId: "p2" }, MANUAL), SyncTargetError);
    assert.throws(() => syncTargets(all, { connectionId: "x" }, MANUAL), SyncTargetError);
    assert.throws(() => syncTargets([all[2]], {}, MANUAL), SyncTargetError);
  });
});

describe("runSyncs", () => {
  it("sincroniza uma por vez, pula a recente e segue depois de uma falha", async () => {
    const called: string[] = [];
    const errors: string[] = [];
    const targets = [
      conn("a", "p1"),
      conn("b", "p1", { lastSyncedAt: new Date(now - SYNC_COOLDOWN_MS + 1000) }),
      conn("c", "p1", { lastSyncedAt: new Date(now - SYNC_COOLDOWN_MS - 1000) }),
      conn("d", "p1"),
    ];
    const reports = await runSyncs(
      targets,
      async (id) => {
        called.push(id);
        if (id === "c") throw new Error("Pluggy item-c 500 com detalhes internos");
      },
      (id) => errors.push(id),
      now,
    );
    assert.deepEqual(called, ["a", "c", "d"]);
    assert.deepEqual(errors, ["c"]);
    assert.deepEqual(reports.map((r) => [r.conexaoId, r.resultado]), [
      ["a", "sincronizada"],
      ["b", "pulada"],
      ["c", "falhou"],
      ["d", "sincronizada"],
    ]);
    assert.ok(!JSON.stringify(reports).includes("item-"), "não vaza id da Pluggy nem o erro cru");
  });
});
