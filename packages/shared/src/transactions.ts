/** Conta de cartão de crédito (convenção Pluggy: positivo = débito/cobrança). */
export function isCreditAccount(accountType: string | null | undefined): boolean {
  if (!accountType) return false;
  const t = accountType.toUpperCase();
  return t.includes("CREDIT");
}

/**
 * Indica se a transação é saída de dinheiro (despesa/cobrança).
 * Conta corrente: negativo = saída. Cartão: positivo = cobrança.
 */
export function isTransactionOutflow(
  amount: number,
  accountType: string | null | undefined,
): boolean {
  if (amount === 0) return false;
  if (isCreditAccount(accountType)) return amount > 0;
  return amount < 0;
}

/**
 * Valor com sinal para exibição: cartão mostra compras negativas e pagamentos positivos.
 */
export function toSignedDisplayAmount(
  amount: number,
  accountType: string | null | undefined,
): number {
  return isCreditAccount(accountType) ? -amount : amount;
}

/** Conta de investimento agregada no Open Finance (saldo já entra na carteira de posições). */
export function isInvestmentAccount(accountType: string | null | undefined): boolean {
  if (!accountType) return false;
  return accountType.toUpperCase() === "INVESTMENT";
}

/** Contribuição da conta para o patrimônio líquido (contas somam, faturas de cartão subtraem). */
export function accountNetWorthContribution(
  balance: number,
  accountType: string | null | undefined,
): number {
  if (isInvestmentAccount(accountType)) return 0;
  if (isCreditAccount(accountType)) return -Math.abs(balance);
  return balance;
}

const SAME_PERSON_TRANSFER_PREFIXES = [
  "Transferência mesma titularidade",
  "Same person transfer",
] as const;

const TRANSFER_DESCRIPTION_MARKERS = [
  "transferência recebida",
  "transferencia recebida",
  "transferência enviada",
  "transferencia enviada",
  "same person transfer",
  "mesma titularidade",
  "pix enviado",
  "pix recebido",
] as const;

const CREDIT_CARD_PAYMENT_PREFIXES = [
  "Pagamento de cartão de crédito",
  "Credit card payment",
] as const;

/** Pix pago com cartão: o banco credita e debita a conta; o gasto real é a cobrança no cartão. */
const PIX_ON_CREDIT_MARKERS = ["crédito liberado para pix", "credito liberado para pix", "pix enviado com cartão", "pix enviado com cartao"] as const;

const AUTOMATIC_INVESTMENT_CATEGORIES = ["Investimento automático", "Automatic investment"] as const;

/** Parcelamento via Pix que a Pluggy classifica como cartão, mas não é fatura. */
const NOT_A_CARD_BILL_MARKERS = ["pagaleve"] as const;

function normalizeForNameMatch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function nameMatchTokens(personName: string): string[] {
  return normalizeForNameMatch(personName)
    .split(" ")
    .filter((token) => token.length >= 3);
}

function descriptionIndicatesTransfer(description: string): boolean {
  const lower = description.toLowerCase();
  return TRANSFER_DESCRIPTION_MARKERS.some((marker) => lower.includes(marker));
}

export function descriptionMatchesPersonName(description: string, personName: string): boolean {
  const normalizedDescription = normalizeForNameMatch(description);
  const normalizedPerson = normalizeForNameMatch(personName);
  if (!normalizedPerson) return false;

  if (normalizedPerson.length >= 6 && normalizedDescription.includes(normalizedPerson)) {
    return true;
  }

  const tokens = nameMatchTokens(personName);
  if (tokens.length === 0) return false;

  if (tokens.length === 1) {
    return normalizedDescription.includes(tokens[0]!);
  }

  const first = tokens[0]!;
  const last = tokens[tokens.length - 1]!;
  return normalizedDescription.includes(first) && normalizedDescription.includes(last);
}

/**
 * Indica transferência entre contas da mesma titularidade.
 * Usa categoria Pluggy e, quando disponível, o nome da pessoa na descrição
 * (ex.: Nubank registra "Transferência Recebida|DEBORA BRUM..." sem a categoria correta).
 */
export function isSamePersonTransfer(
  category: string | null | undefined,
  description?: string | null,
  personName?: string | null,
): boolean {
  if (category && SAME_PERSON_TRANSFER_PREFIXES.some((prefix) => category.startsWith(prefix))) {
    return true;
  }

  if (!personName || !description) return false;
  if (!descriptionIndicatesTransfer(description)) return false;
  return descriptionMatchesPersonName(description, personName);
}

export function isPixOnCreditLeg(description: string | null | undefined): boolean {
  const text = (description ?? "").toLowerCase();
  return PIX_ON_CREDIT_MARKERS.some((marker) => text.includes(marker));
}

export function isAutomaticInvestmentMovement(category: string | null | undefined): boolean {
  return AUTOMATIC_INVESTMENT_CATEGORIES.some((name) => category === name);
}

export function isCreditCardBillPayment(
  category: string | null | undefined,
  description: string | null | undefined,
): boolean {
  const lowered = (description ?? "").toLowerCase();
  if (NOT_A_CARD_BILL_MARKERS.some((marker) => lowered.includes(marker))) return false;
  if (category && CREDIT_CARD_PAYMENT_PREFIXES.some((prefix) => category.startsWith(prefix))) {
    return true;
  }
  const text = (description ?? "").toLowerCase();
  return (
    text.includes("pagamento de fatura") ||
    text.includes("fatura paga") ||
    text.includes("pagamento com saldo")
  );
}

/**
 * Indica se a transação entra no fluxo de caixa (entradas/saídas do painel).
 * Exclui pagamentos de fatura e transferências entre contas próprias, que
 * aparecem em banco e cartão e inflam receitas/despesas sem refletir gasto real.
 */
export function countsTowardCashFlow(
  amount: number,
  accountType: string | null | undefined,
  category: string | null | undefined,
  description?: string | null,
  personName?: string | null,
): boolean {
  if (amount === 0) return false;

  if (isCreditAccount(accountType)) {
    // Cartão: só compras (positivo) entram; pagamentos (negativo) são liquidação de dívida.
    return amount > 0;
  }

  if (isSamePersonTransfer(category, description, personName)) return false;
  if (isCreditCardBillPayment(category, description)) return false;
  if (isPixOnCreditLeg(description)) return false;
  if (isAutomaticInvestmentMovement(category)) return false;

  return true;
}

/** Categoria usada para marcar transferência entre contas da própria família. */
export const INTERNAL_TRANSFER_CATEGORY = "Transferência mesma titularidade";

export interface InternalTransferCandidate {
  id: string;
  date: Date;
  amount: number;
  accountId: string;
  accountType: string | null | undefined;
  category: string | null | undefined;
  description?: string | null;
}

const TRANSFER_LIKE_MARKERS = ["transf", "pix", "ted", "doc ", "mesma titularidade"] as const;
const SALARY_CATEGORIES = ["Salário", "Salary"] as const;
/** Até quantos dias a saída e a entrada podem estar uma da outra. */
const INTERNAL_TRANSFER_MATCH_DAYS = 1;

function looksLikeTransfer(tx: InternalTransferCandidate): boolean {
  if (tx.category && /^(transfer|transferência)/i.test(tx.category)) return true;
  const text = ` ${(tx.description ?? "").toLowerCase()} `;
  return TRANSFER_LIKE_MARKERS.some((marker) => text.includes(marker));
}

function canPair(tx: InternalTransferCandidate): boolean {
  if (tx.amount === 0 || isCreditAccount(tx.accountType) || isInvestmentAccount(tx.accountType)) {
    return false;
  }
  if (tx.category && SALARY_CATEGORIES.some((c) => tx.category === c)) return false;
  if (isCreditCardBillPayment(tx.category, tx.description)) return false;
  if (isPixOnCreditLeg(tx.description)) return false;
  return true;
}

/**
 * Transferências entre contas da família (ex.: Itaú → Nubank, ou de uma pessoa
 * para outra do mesmo login). Não são renda nem gasto: o dinheiro só mudou de conta.
 *
 * Reconhece de dois jeitos:
 * - a saída de uma conta e a entrada do mesmo valor em outra conta, no mesmo dia
 *   (ou no dia seguinte), quando pelo menos um lado parece transferência;
 * - a descrição da transferência traz o nome de alguém da família.
 */
export function findInternalTransferIds(
  txs: InternalTransferCandidate[],
  familyNames: string[] = [],
): Set<string> {
  const ids = new Set<string>();

  for (const tx of txs) {
    if (isSamePersonTransfer(tx.category, tx.description, null)) ids.add(tx.id);
    else if (
      canPair(tx) &&
      tx.description &&
      descriptionIndicatesTransfer(tx.description) &&
      familyNames.some((name) => familyNameInDescription(tx.description!, name))
    ) {
      ids.add(tx.id);
    }
  }

  const outflows = txs.filter((tx) => canPair(tx) && tx.amount < 0 && !ids.has(tx.id));
  const inflows = txs.filter((tx) => canPair(tx) && tx.amount > 0 && !ids.has(tx.id));
  const used = new Set<string>();
  for (const out of outflows) {
    const match = inflows.find(
      (inc) =>
        !used.has(inc.id) &&
        inc.accountId !== out.accountId &&
        Math.abs(inc.amount + out.amount) < 0.005 &&
        Math.abs(diffDateKeys(toDayKey(out.date), toDayKey(inc.date))) <= INTERNAL_TRANSFER_MATCH_DAYS &&
        (looksLikeTransfer(out) || looksLikeTransfer(inc)),
    );
    if (match) {
      used.add(match.id);
      ids.add(out.id);
      ids.add(match.id);
    }
  }

  return ids;
}

/** Marca as transferências internas com {@link INTERNAL_TRANSFER_CATEGORY} (altera os objetos). */
export function markInternalTransfers<T extends InternalTransferCandidate>(
  txs: T[],
  familyNames: string[] = [],
): T[] {
  const ids = findInternalTransferIds(txs, familyNames);
  for (const tx of txs) {
    if (ids.has(tx.id) && !isSamePersonTransfer(tx.category, null, null)) {
      tx.category = INTERNAL_TRANSFER_CATEGORY;
    }
  }
  return txs;
}

/**
 * Nome de alguém da família na descrição, por palavra inteira (para "LEO" não
 * casar com "CLEONICE"). Bancos cortam o sobrenome, então basta o primeiro nome
 * e mais um pedaço do nome, ou só o primeiro quando a pessoa tem um nome só.
 */
function familyNameInDescription(description: string, personName: string): boolean {
  const words = new Set(normalizeForNameMatch(description).split(" "));
  const tokens = nameMatchTokens(personName);
  if (tokens.length === 0 || !words.has(tokens[0]!)) return false;
  if (tokens.length === 1) return true;
  return tokens.slice(1).some((token) => words.has(token));
}

function toDayKey(date: Date): string {
  return date.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

function diffDateKeys(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}
