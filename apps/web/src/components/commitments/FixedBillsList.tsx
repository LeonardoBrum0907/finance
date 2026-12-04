import { Fragment, useMemo, useState } from "react";
import { ChevronDown, ExternalLink, Pencil, Trash2 } from "lucide-react";
import type { FixedBillEntryState, ManagedAccountDTO, ManagedAccountEntryDTO } from "@finance/shared";
import {
  daysUntil,
  daysUntilLabel,
  fixedBillDisplayName,
  fixedBillEntryInCycle,
  fixedBillEntryState,
  fixedBillEntryStateLabel,
  fixedBillHistory,
  fixedBillLastCharge,
  fixedBillNextEntry,
  fixedBillPaidTotal,
  fixedBillPriceChange,
  fixedBillsCycleProgress,
  fixedBillsTotals,
  recurringBillKindLabel,
  todayDateKeyInTimeZone,
} from "@finance/shared";
import { formatCurrency } from "../../lib/format";
import { Switch } from "../Switch";
import { TransactionDetailModal } from "../dashboard/TransactionDetailModal";
import type { BillCycleSelection } from "./AccountsSection";

interface Props {
  /** Contas fixas (ligadas e desligadas). */
  accounts: ManagedAccountDTO[];
  currencyCode: string;
  billCycle?: BillCycleSelection;
  onToggle: (account: ManagedAccountDTO) => void;
  onEdit: (account: ManagedAccountDTO) => void;
  onDelete: (account: ManagedAccountDTO) => void;
}

type RowGroup = FixedBillEntryState | "none" | "off";

const GROUP_ORDER: RowGroup[] = ["late", "not_in_statement", "upcoming", "paid", "skipped", "none", "off"];

function groupTitle(group: RowGroup, cycleLabel: string | undefined): string {
  switch (group) {
    case "late":
      return "Atrasadas";
    case "not_in_statement":
      return "Ainda não apareceram no extrato";
    case "upcoming":
      return cycleLabel ? `A vencer na fatura de ${cycleLabel}` : "A vencer";
    case "paid":
      return cycleLabel ? `Pagas na fatura de ${cycleLabel}` : "Pagas";
    case "skipped":
      return "Ignoradas";
    case "none":
      return cycleLabel ? `Sem cobrança na fatura de ${cycleLabel}` : "Sem cobrança prevista";
    case "off":
      return "Desligadas";
  }
}

const STATE_CHIP: Record<FixedBillEntryState, string> = {
  paid: "border-positive/30 bg-positive/10 text-positive",
  upcoming: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  late: "border-negative/30 bg-negative/10 text-negative",
  not_in_statement: "border-app-border bg-app-bg/60 text-muted-foreground",
  skipped: "border-app-border bg-app-bg/60 text-muted-foreground",
};

const ICON_COLORS = ["#7c3aed", "#e44332", "#1d4ed8", "#673de6", "#9b1fb6", "#f97316", "#dc2626", "#0f766e", "#0891b2", "#ca8a04"];

function iconColor(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return ICON_COLORS[hash % ICON_COLORS.length]!;
}

function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .split(" ")
    .filter(Boolean);
  return words
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");
}

function shortDate(dateKey: string): string {
  return new Date(`${dateKey.slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

function monthShort(monthKey: string): string {
  return new Date(`${monthKey}-15T12:00:00`).toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
}

function monthYear(dateKey: string): string {
  return new Date(`${dateKey.slice(0, 10)}T12:00:00`)
    .toLocaleDateString("pt-BR", { month: "short", year: "numeric" })
    .replace(".", "")
    .replace(" de ", "/");
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

interface Row {
  account: ManagedAccountDTO;
  name: string;
  /** Cobrança que a linha acompanha: a da fatura escolhida, ou a próxima. */
  entry: ManagedAccountEntryDTO | null;
  state: FixedBillEntryState | null;
  group: RowGroup;
}

/** Lista das contas fixas com resumo no topo (opção 1 aprovada pelo Léo em 04/12/2026). */
export function FixedBillsList({ accounts, currencyCode, billCycle, onToggle, onEdit, onDelete }: Props) {
  const today = todayDateKeyInTimeZone();
  const [openId, setOpenId] = useState<string | null>(null);
  const [transactionId, setTransactionId] = useState<string | null>(null);

  const rows = useMemo<Row[]>(() => {
    const list = accounts.map((account): Row => {
      const name = fixedBillDisplayName(account);
      if (account.status !== "active") return { account, name, entry: null, state: null, group: "off" };
      const entry = billCycle
        ? fixedBillEntryInCycle(account, billCycle.result, billCycle.cycleKey)
        : fixedBillNextEntry(account.entries, today);
      const state = entry ? fixedBillEntryState(entry, { paidByCard: account.paidByCard, today }) : null;
      return { account, name, entry, state, group: state ?? "none" };
    });
    return list.sort((a, b) => {
      const byGroup = GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group);
      if (byGroup !== 0) return byGroup;
      const aDate = a.entry?.dueDate ?? "9999";
      const bDate = b.entry?.dueDate ?? "9999";
      if (aDate !== bDate) return aDate.localeCompare(bDate);
      return a.name.localeCompare(b.name, "pt-BR");
    });
  }, [accounts, billCycle, today]);

  const totals = fixedBillsTotals(accounts);
  const progress = billCycle ? fixedBillsCycleProgress(accounts, billCycle.result, billCycle.cycleKey) : null;
  const salary = billCycle?.result.expectedSalary ?? 0;
  const late = rows.filter((row) => row.state === "late");
  const missing = rows.filter((row) => row.state === "not_in_statement");
  const raised = rows.filter((row) => row.account.status === "active" && fixedBillPriceChange(row.account.entries));

  const attention = [
    late.length > 0 && `${late.length} ${late.length === 1 ? "atrasada" : "atrasadas"}`,
    missing.length > 0 && `${missing.length} fora do extrato`,
    raised.length > 0 && `${raised.length} ${raised.length === 1 ? "subiu" : "subiram"} de preço`,
  ].filter(Boolean);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))]">
        <Kpi label="Por mês" value={formatCurrency(totals.monthly, currencyCode)}>
          {totals.count} {totals.count === 1 ? "conta ligada" : "contas ligadas"}
        </Kpi>
        <Kpi label="Por ano" value={formatCurrency(totals.yearly, currencyCode)}>
          se nada mudar
        </Kpi>
        {progress && billCycle && (
          <Kpi label="Falta pagar nesta fatura" value={formatCurrency(progress.pending, currencyCode)}>
            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-app-border">
              <span className="block h-full rounded-full bg-brand" style={{ width: percent(progress.paidRatio) }} />
            </span>
            <span className="mt-1 block">
              {percent(progress.paidRatio)} pago na fatura de {billCycle.label}
            </span>
          </Kpi>
        )}
        {salary > 0 && (
          <Kpi label="Do salário" value={percent(totals.monthly / salary)}>
            salário de {formatCurrency(salary, currencyCode)}
          </Kpi>
        )}
        {attention.length > 0 && (
          <Kpi
            label="Precisa de atenção"
            value={formatCurrency(
              late.reduce((sum, row) => sum + (row.entry?.amount ?? 0), 0),
              currencyCode,
            )}
            valueClassName={late.length > 0 ? "text-negative" : undefined}
          >
            {attention.join(", ")}
          </Kpi>
        )}
      </div>

      <div className="overflow-hidden rounded-card border border-app-border/60 bg-app-surface shadow-card">
        {rows.map((row, index) => {
          const showHeader = index === 0 || rows[index - 1]!.group !== row.group;
          const open = openId === row.account.id;
          return (
            <Fragment key={row.account.id}>
              {showHeader && (
                <div className="border-b border-app-border/60 bg-app-bg/60 px-4 py-2 text-xs font-semibold text-muted-foreground">
                  {groupTitle(row.group, billCycle?.label)}
                </div>
              )}
              <BillRow
                row={row}
                open={open}
                today={today}
                currencyCode={currencyCode}
                onClick={() => setOpenId(open ? null : row.account.id)}
              />
              {open && (
                <BillDetail
                  row={row}
                  today={today}
                  currencyCode={currencyCode}
                  onOpenTransaction={setTransactionId}
                  onToggle={() => onToggle(row.account)}
                  onEdit={() => onEdit(row.account)}
                  onDelete={() => onDelete(row.account)}
                />
              )}
            </Fragment>
          );
        })}
      </div>

      <TransactionDetailModal transactionId={transactionId} onClose={() => setTransactionId(null)} />
    </div>
  );
}

function Kpi({
  label,
  value,
  valueClassName,
  children,
}: {
  label: string;
  value: string;
  valueClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-app-border/60 bg-app-surface px-3.5 py-3 shadow-card">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`font-display text-xl font-bold whitespace-nowrap text-foreground ${valueClassName ?? ""}`}>
        {value}
      </p>
      <div className="text-xs text-muted-foreground">{children}</div>
    </div>
  );
}

function BillRow({
  row,
  open,
  today,
  currencyCode,
  onClick,
}: {
  row: Row;
  open: boolean;
  today: string;
  currencyCode: string;
  onClick: () => void;
}) {
  const { account, name, entry, state } = row;
  const history = fixedBillHistory(account.entries, today, 6);
  const max = Math.max(...history.map((month) => month.amount ?? 0), 1);
  const change = fixedBillPriceChange(account.entries);
  const meta = [
    recurringBillKindLabel(account.billKind),
    account.category,
    account.bankAccountName,
    account.personName,
  ].filter(Boolean);
  const off = account.status !== "active";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      className={`grid w-full cursor-pointer grid-cols-[2.5rem_minmax(0,1fr)_auto_1.25rem] items-center gap-3 border-b border-app-border/60 px-4 py-3 text-left last:border-b-0 hover:bg-app-bg/40 md:grid-cols-[2.5rem_minmax(0,1.6fr)_minmax(0,1fr)_5.5rem_auto_1.25rem] md:gap-4 ${
        open ? "bg-brand/5" : ""
      } ${off ? "opacity-60" : ""}`}
    >
      <span
        className="grid h-10 w-10 place-items-center rounded-xl font-display text-sm font-extrabold text-white"
        style={{ background: iconColor(name) }}
        aria-hidden
      >
        {initials(name)}
      </span>

      <span className="min-w-0">
        <span className="block truncate font-display text-[15px] font-bold text-foreground">{name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {[...meta, account.nickname ? `extrato: ${account.title}` : null].filter(Boolean).join(" · ") ||
            "Sem categoria"}
        </span>
      </span>

      <span className="hidden min-w-0 md:block">
        {entry ? (
          <>
            <span className="block text-[13px] font-semibold whitespace-nowrap text-foreground">
              {shortDate(entry.dueDate)}
              {state !== "paid" && ` · ${daysUntilLabel(daysUntil(entry.dueDate, today))}`}
            </span>
            <span className="block text-xs text-muted-foreground">
              {account.dayOfMonth ? `todo dia ${account.dayOfMonth}` : ""}
            </span>
          </>
        ) : (
          <span className="block text-xs text-muted-foreground">
            {account.dayOfMonth ? `todo dia ${account.dayOfMonth}` : "Sem data"}
          </span>
        )}
      </span>

      <span className="hidden h-7 items-end gap-[3px] md:flex" title="Últimos 6 meses">
        {history.map((month, i) => (
          <i
            key={month.monthKey}
            className={`flex-1 rounded-sm ${i === history.length - 1 ? "bg-brand" : "bg-brand/35"} ${
              month.status === "pending" ? "opacity-50" : ""
            }`}
            style={{ height: month.amount ? `${Math.max(18, (month.amount / max) * 100)}%` : "2px" }}
          />
        ))}
      </span>

      <span className="text-right">
        <span className="block font-display text-base font-extrabold whitespace-nowrap text-foreground">
          {formatCurrency(entry?.amount ?? account.expectedAmount, currencyCode)}
        </span>
        {change && !off ? (
          <span className="block text-xs whitespace-nowrap text-negative">
            subiu {formatCurrency(change.to - change.from, currencyCode)} em {monthShort(change.monthKey)}
          </span>
        ) : null}
        {state && (
          <span
            className={`mt-0.5 inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${STATE_CHIP[state]}`}
          >
            {fixedBillEntryStateLabel(state)}
          </span>
        )}
        {off && <span className="block text-xs text-muted-foreground">Desligada</span>}
      </span>

      <ChevronDown
        className={`h-4 w-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
        aria-hidden
      />
    </button>
  );
}

function BillDetail({
  row,
  today,
  currencyCode,
  onOpenTransaction,
  onToggle,
  onEdit,
  onDelete,
}: {
  row: Row;
  today: string;
  currencyCode: string;
  onOpenTransaction: (id: string) => void;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { account } = row;
  const history = fixedBillHistory(account.entries, today, 6);
  const max = Math.max(...history.map((month) => month.amount ?? 0), 1);
  const change = fixedBillPriceChange(account.entries);
  const last = fixedBillLastCharge(account.entries);
  const paid = fixedBillPaidTotal(account.entries);
  const kind = recurringBillKindLabel(account.billKind);
  const active = account.status === "active";

  return (
    <div className="grid gap-5 border-b border-app-border/60 bg-brand/5 px-4 pt-1 pb-4 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] md:pl-[4.5rem]">
      <div>
        <p className="pt-3 text-xs text-muted-foreground">Últimos 6 meses</p>
        <div className="flex h-32 items-end gap-2 pt-2">
          {history.map((month, i) => (
            <div key={month.monthKey} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <em className="text-[11px] whitespace-nowrap text-muted-foreground not-italic">
                {month.amount != null ? formatCurrency(month.amount, currencyCode).replace(/R\$\s?/, "") : "-"}
              </em>
              <i
                className={`w-full max-w-10 rounded-t-md rounded-b-sm ${
                  i === history.length - 1 ? "bg-brand" : "bg-brand/40"
                } ${month.status === "pending" ? "opacity-50" : ""}`}
                style={{ height: month.amount ? `${(month.amount / max) * 72}%` : "2px" }}
              />
              <em className="text-[11px] text-muted-foreground not-italic">{monthShort(month.monthKey)}</em>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 content-start gap-x-4 gap-y-3 pt-3">
        <Fact label="Desde">{account.firstChargeDate ? monthYear(account.firstChargeDate) : "Sem registro"}</Fact>
        <Fact label="Pago no app">
          {formatCurrency(paid.total, currencyCode)}
          <span className="block text-xs font-normal text-muted-foreground">
            em {paid.count} {paid.count === 1 ? "cobrança" : "cobranças"}
          </span>
        </Fact>
        <Fact label="Última cobrança">
          {last
            ? `${shortDate(last.paidAt ?? last.dueDate)}${account.bankAccountName ? ` no ${account.bankAccountName}` : ""}`
            : "Nenhuma ainda"}
        </Fact>
        <Fact label="Reajuste">
          {change ? (
            <span className="text-negative">
              +{Math.round(change.ratio * 100)}% em {monthShort(change.monthKey)}
            </span>
          ) : (
            "Sem reajuste recente"
          )}
        </Fact>
        <Fact label="Tipo">{kind ?? "Não definido"}</Fact>
        <Fact label="Vencimento">
          {account.dayOfMonth ? `Todo dia ${account.dayOfMonth}` : "Sem data"}
          {(account.amountEditedByUser || account.dayEditedByUser) && (
            <span className="block text-xs font-normal text-muted-foreground">
              {account.amountEditedByUser && account.dayEditedByUser
                ? "Valor e dia editados por você"
                : account.amountEditedByUser
                  ? "Valor editado por você"
                  : "Dia editado por você"}
            </span>
          )}
        </Fact>

        <div className="col-span-2 flex flex-wrap items-center gap-2 pt-1">
          {last?.transactionId && (
            <button type="button" onClick={() => onOpenTransaction(last.transactionId!)} className={ghostClass}>
              <ExternalLink className="h-3.5 w-3.5" /> Ver última cobrança
            </button>
          )}
          <button type="button" onClick={onEdit} className={ghostClass}>
            <Pencil className="h-3.5 w-3.5" /> Editar
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-negative/20 bg-app-surface px-3 py-1.5 text-xs font-semibold text-negative hover:bg-negative/5"
          >
            <Trash2 className="h-3.5 w-3.5" /> Excluir
          </button>
          <span className="ml-auto inline-flex items-center gap-2 text-xs text-muted-foreground">
            {active ? "Ligada" : "Desligada"}
            <Switch checked={active} onChange={onToggle} label={active ? "Desligar conta" : "Ligar conta"} />
          </span>
        </div>
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="text-sm font-semibold text-foreground">{children}</div>
    </div>
  );
}

const ghostClass =
  "inline-flex cursor-pointer items-center gap-1 rounded-lg border border-app-border bg-app-surface px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-app-bg";
