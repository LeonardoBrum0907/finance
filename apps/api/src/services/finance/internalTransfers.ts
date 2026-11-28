import { markInternalTransfers, type InternalTransferCandidate } from "@finance/shared";
import { prisma } from "../../prisma.js";

/**
 * Marca as transferências entre contas da família para não contarem como renda
 * extra nem como gasto. Usa o nome de todas as pessoas do login, mesmo quando a
 * tela mostra só uma delas.
 */
export async function markHouseholdInternalTransfers<T extends InternalTransferCandidate>(
  userId: string,
  txs: T[],
): Promise<T[]> {
  const people = await prisma.person.findMany({ where: { userId }, select: { name: true } });
  return markInternalTransfers(txs, people.map((p) => p.name));
}
