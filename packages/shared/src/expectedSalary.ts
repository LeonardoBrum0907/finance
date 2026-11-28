/** Salários lançados em até 4 dias um do outro contam como o mesmo pagamento. */
const SALARY_GROUP_DAYS = 4;

export interface SalaryEntry {
  /** AAAA-MM-DD */
  date: string;
  /** Valor positivo recebido. */
  amount: number;
  /** Descrição do lançamento, para separar o 13º do salário do mês. */
  description?: string | null;
}

const THIRTEENTH_PATTERN =
  /DECIMO\s*TERC|\b13\s*[º°OªA]?\s*(SAL|PARC)|\bSAL\w*\s*13\b|\bADIANT\w*\s*(DE\s*|DO\s*)?13\b/;

/**
 * Lançamento do 13º salário. O banco costuma categorizar como "Salário", mas ele
 * não se repete todo mês, então não entra no salário esperado.
 *
 * @example isThirteenthSalary("PAGTO 13O SALARIO") // true
 */
export function isThirteenthSalary(description: string | null | undefined): boolean {
  if (!description) return false;
  const normalized = description
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  return THIRTEENTH_PATTERN.test(normalized);
}

/** Folga em relação ao salário de referência para o pagamento contar como só salário. */
const SALARY_MATCH_RATIO = 0.2;
/** Pagamento sozinho abaixo desta fração do salário de referência é 13º. */
const SMALL_PAYMENT_RATIO = 0.6;
const REFERENCE_GROUPS = 6;
const MIN_REFERENCE_GROUPS = 2;

interface SalaryGroup {
  indexes: number[];
  total: number;
  date: string;
}

function groupSalaries(entries: SalaryEntry[]): SalaryGroup[] {
  const order = entries.map((_, i) => i).sort((a, b) => entries[a]!.date.localeCompare(entries[b]!.date));
  const groups: SalaryGroup[] = [];
  for (const index of order) {
    const entry = entries[index]!;
    const last = groups[groups.length - 1];
    if (last && daysApart(last.date, entry.date) <= SALARY_GROUP_DAYS) {
      last.indexes.push(index);
      last.total += entry.amount;
    } else {
      groups.push({ indexes: [index], total: entry.amount, date: entry.date });
    }
  }
  return groups;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Combinações de 1 ou 2 lançamentos do grupo que podem ser o 13º. */
function removalCandidates(indexes: number[]): number[][] {
  const result: number[][] = indexes.map((i) => [i]);
  for (let a = 0; a < indexes.length; a++) {
    for (let b = a + 1; b < indexes.length; b++) result.push([indexes[a]!, indexes[b]!]);
  }
  return result.filter((removed) => removed.length < indexes.length);
}

/**
 * Lançamentos de salário que são, na verdade, 13º. Além da descrição ("13º", "décimo
 * terceiro"), o banco às vezes lança o 13º com a mesma descrição do salário. Em
 * novembro e dezembro, compara cada pagamento com o salário dos meses anteriores
 * (mediana): o lançamento que sobra acima dele, ou um pagamento pequeno sozinho, é 13º.
 *
 * @example
 * // Salário de 2.000 nos meses anteriores; em 25/11 entram 2.000 e 900 como "SALARIO".
 * findThirteenthSalaryIndexes([...history, nov2000, nov900]) // Set { índice dos 900 }
 */
export function findThirteenthSalaryIndexes(entries: SalaryEntry[]): Set<number> {
  const result = new Set<number>();
  entries.forEach((entry, i) => {
    if (isThirteenthSalary(entry.description)) result.add(i);
  });

  const monthlyIndexes = entries.map((_, i) => i).filter((i) => !result.has(i));
  const monthly = monthlyIndexes.map((i) => entries[i]!);
  const groups = groupSalaries(monthly).map((group) => ({
    ...group,
    indexes: group.indexes.map((i) => monthlyIndexes[i]!),
  }));

  for (let g = 0; g < groups.length; g++) {
    const group = groups[g]!;
    const month = Number(group.date.slice(5, 7));
    if (month !== 11 && month !== 12) continue;
    const yearStart = `${group.date.slice(0, 4)}-11-01`;
    const reference = groups
      .slice(0, g)
      .filter((previous) => previous.date < yearStart)
      .slice(-REFERENCE_GROUPS)
      .map((previous) => previous.total);
    if (reference.length < MIN_REFERENCE_GROUPS) continue;
    const salary = median(reference);
    if (salary <= 0) continue;

    if (group.total < salary * SMALL_PAYMENT_RATIO) {
      group.indexes.forEach((i) => result.add(i));
      continue;
    }
    if (group.total <= salary * (1 + SALARY_MATCH_RATIO) || group.indexes.length < 2) continue;

    let best: { removed: number[]; gap: number } | null = null;
    for (const removed of removalCandidates(group.indexes)) {
      const rest = group.total - removed.reduce((sum, i) => sum + entries[i]!.amount, 0);
      const gap = Math.abs(rest - salary);
      if (gap > salary * SALARY_MATCH_RATIO) continue;
      if (!best || gap < best.gap) best = { removed, gap };
    }
    best?.removed.forEach((i) => result.add(i));
  }
  return result;
}

export interface ThirteenthSalaryCandidate {
  date: Date;
  amount: number;
  accountType: string | null | undefined;
  category: string | null | undefined;
  description?: string | null;
}

/** Categoria do 13º depois de separado do salário: renda que não se repete. */
export const THIRTEENTH_SALARY_CATEGORY = "Renda não recorrente";

function brtDateKey(date: Date): string {
  return date.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

/**
 * Tira da categoria Salário os lançamentos que são 13º (altera os objetos), para que
 * não entrem no salário esperado nem no salário do ciclo. Precisa do histórico de
 * salários dos meses anteriores na mesma lista.
 */
export function markThirteenthSalaries<T extends ThirteenthSalaryCandidate>(txs: T[]): T[] {
  const salaries = txs.filter(
    (tx) => tx.category === "Salário" && !tx.accountType?.toUpperCase().includes("CREDIT") && tx.amount > 0,
  );
  const flagged = findThirteenthSalaryIndexes(
    salaries.map((tx) => ({ date: brtDateKey(tx.date), amount: tx.amount, description: tx.description })),
  );
  salaries.forEach((tx, i) => {
    if (flagged.has(i)) tx.category = THIRTEENTH_SALARY_CATEGORY;
  });
  return txs;
}

export interface ExpectedSalary {
  /** Valor do próximo salário: o último pagamento (somando os lançamentos dele). */
  amount: number;
  /** Datas em que o salário já entrou na conta (até hoje). */
  receivedDates: string[];
}

function daysApart(a: string, b: string): number {
  return Math.abs(
    Math.round((Date.parse(`${b}T12:00:00.000Z`) - Date.parse(`${a}T12:00:00.000Z`)) / 86_400_000),
  );
}

/**
 * Valor do salário esperado e as datas em que ele já entrou. O banco pode lançar
 * o salário antes, com data futura (Itaú, 25/11/2026 visto em 24/11): esse
 * lançamento dá o valor, mas não conta como recebido, porque ainda não está no
 * saldo. Antes ele contava, e o ciclo deixava o salário de fora.
 *
 * @example resolveExpectedSalary([{ date: "2026-11-25", amount: 2000 }], "2026-11-24")
 * // { amount: 2000, receivedDates: [] }
 */
export function resolveExpectedSalary(salaries: SalaryEntry[], today: string): ExpectedSalary {
  const thirteenth = findThirteenthSalaryIndexes(salaries);
  const monthly = salaries.filter((_, i) => !thirteenth.has(i));
  if (monthly.length === 0) return { amount: 0, receivedDates: [] };
  const sorted = [...monthly].sort((a, b) => b.date.localeCompare(a.date));
  const latest = sorted[0]!.date;
  const amount = sorted
    .filter((s) => daysApart(s.date, latest) <= SALARY_GROUP_DAYS)
    .reduce((sum, s) => sum + s.amount, 0);
  return {
    amount: Math.round(amount * 100) / 100,
    receivedDates: sorted.filter((s) => s.date <= today).map((s) => s.date),
  };
}
