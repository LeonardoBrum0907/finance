import { useMemo, useState } from "react";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import type {
  BillCyclesResult,
  ManagedAccountDTO,
  PersonDTO,
  RecurringBillDTO,
  SimulationScenarioDTO,
  UpdateRecurringBillInput,
} from "@finance/shared";
import {
  fixedBillDisplayName,
  managedAccountKindLabel,
  managedAccountLegacyId,
  managedAccountToCommitmentDTO,
  managedAccountToRecurringBillDTO,
  managedAccountToScenarioDTO,
  todayDateKeyInTimeZone,
} from "@finance/shared";
import { formatCurrency } from "../../lib/format";
import { useConfirm } from "../../lib/confirm";
import { cardClass } from "../dashboard/motion";
import { RecurringBillEditModal } from "./RecurringBillEditModal";
import { CalcValue, type Calculation } from "../calc/Calculation";
import { PlannedCard } from "./PlannedCard";
import type { PlannedCard as PlannedCardOption } from "./PlannedPurchaseModal";
import { commitmentNextPendingEntry, filterAccountsByPerson } from "./accounts";
import { FixedBillsList } from "./FixedBillsList";

interface Props {
  /** Contas ativas, desligadas e compras planejadas (ligadas ou não). */
  accounts: ManagedAccountDTO[];
  /** Encerradas (concluídas, canceladas, arquivadas), mostradas só quando pedidas. */
  closedAccounts?: ManagedAccountDTO[];
  showClosed: boolean;
  onShowClosedChange: (value: boolean) => void;
  people: PersonDTO[];
  cards: PlannedCardOption[];
  currencyCode: string;
  personId?: string;
  loading?: boolean;
  detecting?: boolean;
  savingBill?: boolean;
  busyPlannedId?: string | null;
  /** Fatura selecionada: o status das contas passa a ser dessa fatura. */
  billCycle?: BillCycleSelection;
  onDetect: () => void;
  onPlan: () => void;
  onUpdateBill: (id: string, body: UpdateRecurringBillInput) => void;
  onDeleteBill: (id: string) => void;
  onCancelCommitment: (id: string) => void;
  onToggleBill: (account: ManagedAccountDTO) => void;
  onTogglePlanned: (scenario: SimulationScenarioDTO) => void;
  onEditPlanned: (scenario: SimulationScenarioDTO) => void;
  onBoughtPlanned: (scenario: SimulationScenarioDTO) => void;
  onDeletePlanned: (scenario: SimulationScenarioDTO) => void;
}

function SectionHeader({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h2 className="font-display text-base font-semibold text-foreground" title={hint}>
        {title}
      </h2>
      {action}
    </div>
  );
}

const sectionButtonClass =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-brand/30 bg-brand/5 px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand/10 disabled:opacity-60";

/** Compromissos em três listas: o que você planeja, as contas fixas e os parcelamentos. */
export function AccountsSection({
  accounts,
  closedAccounts = [],
  showClosed,
  onShowClosedChange,
  people,
  cards,
  currencyCode,
  personId,
  loading,
  detecting,
  savingBill,
  busyPlannedId,
  billCycle,
  onDetect,
  onPlan,
  onUpdateBill,
  onDeleteBill,
  onCancelCommitment,
  onToggleBill,
  onTogglePlanned,
  onEditPlanned,
  onBoughtPlanned,
  onDeletePlanned,
}: Props) {
  const confirm = useConfirm();
  const [editingBill, setEditingBill] = useState<RecurringBillDTO | null>(null);

  const scoped = useMemo(() => filterAccountsByPerson(accounts, personId), [accounts, personId]);
  // Ligados primeiro.
  const byActive = (a: ManagedAccountDTO, b: ManagedAccountDTO) =>
    Number(b.status === "active") - Number(a.status === "active");
  const planned = scoped.filter((a) => a.kind === "simulation").sort(byActive);
  const fixed = scoped.filter((a) => a.kind === "fixed_recurring").sort(byActive);
  const installments = scoped.filter((a) => a.kind === "installment_plan" && a.status === "active");
  const closed = filterAccountsByPerson(closedAccounts, personId);

  async function handleDeleteBill(account: ManagedAccountDTO) {
    const ok = await confirm({
      title: "Excluir conta fixa",
      message: `Excluir "${fixedBillDisplayName(account)}"? Ela não será detectada novamente automaticamente.`,
      confirmLabel: "Excluir",
      variant: "danger",
    });
    if (ok) onDeleteBill(managedAccountLegacyId(account));
  }

  if (loading) {
    return (
      <div className={`${cardClass} p-6 text-center text-sm text-muted-foreground`}>
        Carregando compromissos...
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <SectionHeader
          title="Planejado"
          hint="Compras que você ainda vai fazer. Ligada, ela já pesa no ciclo da fatura acima."
          action={
            <button type="button" onClick={onPlan} className={sectionButtonClass}>
              <Plus className="h-3.5 w-3.5" /> Planejar compra
            </button>
          }
        />
        {planned.length === 0 ? (
          <p className="rounded-xl border border-dashed border-app-border px-4 py-6 text-center text-sm text-muted-foreground">
            Nada planejado.
          </p>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {planned.map((account) => {
              const scenario = managedAccountToScenarioDTO(account);
              if (!scenario) return null;
              return (
                <PlannedCard
                  key={account.id}
                  scenario={scenario}
                  cards={cards}
                  currencyCode={currencyCode}
                  busy={busyPlannedId === scenario.id}
                  onToggle={() => onTogglePlanned(scenario)}
                  onEdit={() => onEditPlanned(scenario)}
                  onBought={() => onBoughtPlanned(scenario)}
                  onDelete={() => onDeletePlanned(scenario)}
                />
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <SectionHeader
          title="Contas fixas"
          hint="Detectadas no extrato, em ordem de vencimento. Abra uma linha para ver o histórico e desligar a conta."
          action={
            <button type="button" onClick={onDetect} disabled={detecting} className={sectionButtonClass}>
              <RefreshCw className={`h-3.5 w-3.5 ${detecting ? "animate-spin" : ""}`} />
              {detecting ? "Atualizando..." : "Atualizar do extrato"}
            </button>
          }
        />
        {fixed.length === 0 ? (
          <p className="rounded-xl border border-dashed border-app-border px-4 py-6 text-center text-sm text-muted-foreground">
            Nenhuma conta fixa.
          </p>
        ) : (
          <FixedBillsList
            accounts={fixed}
            currencyCode={currencyCode}
            billCycle={billCycle}
            onToggle={onToggleBill}
            onEdit={(account) => {
              const bill = managedAccountToRecurringBillDTO(account);
              if (bill) setEditingBill(bill);
            }}
            onDelete={(account) => void handleDeleteBill(account)}
          />
        )}
      </section>

      {installments.length > 0 && (
        <section className="space-y-3">
          <SectionHeader title="Parcelamentos" hint="Compras parceladas no cartão, até a última parcela." />
          <div className="grid gap-3 lg:grid-cols-2">
            {installments.map((account) => (
              <CommitmentAccountCard
                key={account.id}
                account={account}
                currencyCode={currencyCode}
                onCancel={() => onCancelCommitment(managedAccountLegacyId(account))}
              />
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <button
          type="button"
          onClick={() => onShowClosedChange(!showClosed)}
          className="text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {showClosed ? "Esconder encerrados" : "Ver encerrados"}
        </button>
        {showClosed &&
          (closed.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nada encerrado ainda.</p>
          ) : (
            <ul className="divide-y divide-app-border/60 rounded-xl border border-app-border bg-app-surface">
              {closed.map((account) => (
                <li key={account.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span className="truncate text-foreground">
                    {account.kind === "fixed_recurring" ? fixedBillDisplayName(account) : account.title}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {managedAccountKindLabel(account.kind)} · {closedStatusLabel(account.status)} ·{" "}
                    {formatCurrency(account.expectedAmount, currencyCode)}
                  </span>
                </li>
              ))}
            </ul>
          ))}
      </section>

      <RecurringBillEditModal
        open={!!editingBill}
        bill={editingBill}
        people={people}
        saving={savingBill}
        onClose={() => setEditingBill(null)}
        onSave={(id, body) => {
          onUpdateBill(id, body);
          setEditingBill(null);
        }}
      />
    </div>
  );
}

/** Parcelas do parcelamento, pagas e a pagar, somando o total. */
function installmentsCalc(account: ManagedAccountDTO, total: number): Calculation {
  const count = account.totalInstallments ?? account.entries.length;
  const entries = [...account.entries].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  return {
    title: "Total do parcelamento",
    lines: entries.map((entry, index) => ({
      label: `Parcela ${entry.sequence ?? index + 1}/${count}`,
      amount: entry.amount,
      op: index === 0 ? undefined : "+",
      detail: `${new Date(entry.dueDate).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} · ${
        entry.status === "paid" ? "paga" : entry.status === "skipped" ? "ignorada" : "a pagar"
      }`,
    })),
    result: total,
  };
}

function closedStatusLabel(status: ManagedAccountDTO["status"]): string {
  switch (status) {
    case "completed":
      return "concluída";
    case "cancelled":
      return "cancelada";
    case "converted":
      return "convertida";
    default:
      return "arquivada";
  }
}

export interface BillCycleSelection {
  cycleKey: string;
  label: string;
  result: BillCyclesResult;
}

function CommitmentAccountCard({
  account,
  currencyCode,
  onCancel,
}: {
  account: ManagedAccountDTO;
  currencyCode: string;
  onCancel: () => void;
}) {
  const commitment = managedAccountToCommitmentDTO(account);
  if (!commitment) return null;

  const today = todayDateKeyInTimeZone();
  const nextPending = commitmentNextPendingEntry(account);

  let statusLabel = "Concluído";
  let statusClass = "border-positive/30 bg-positive/10 text-positive";

  if (account.status === "cancelled") {
    statusLabel = "Cancelado";
    statusClass = "border-app-border bg-app-bg/60 text-muted-foreground";
  } else if (account.status === "active" && nextPending) {
    const dueDateKey = nextPending.dueDate.slice(0, 10);
    statusLabel = dueDateKey < today ? "Pendente · atrasado" : "Pendente";
    statusClass = "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300";
  } else if (account.status === "active") {
    statusLabel = "Em dia";
    statusClass = "border-positive/30 bg-positive/10 text-positive";
  }

  const totalInstallments = account.totalInstallments ?? account.entries.length;

  return (
    <article className={`${cardClass} p-4`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p
            className="truncate font-display text-sm font-semibold text-foreground"
            title={[account.payeeName, account.personName].filter(Boolean).join(" · ")}
          >
            {account.title}
          </p>
          <p className="mt-2 font-display text-lg font-bold text-foreground">
            <CalcValue calc={installmentsCalc(account, commitment.totalAmount)} currencyCode={currencyCode}>
              {formatCurrency(account.expectedAmount, currencyCode)}
            </CalcValue>
            <span className="ml-1 text-xs font-normal text-muted-foreground">/ parcela</span>
          </p>
          {account.status === "active" && nextPending && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">
                Próxima · {nextPending.sequence}/{totalInstallments}
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusClass}`}
              >
                {statusLabel}
              </span>
              <span className="text-[10px] text-muted-foreground">
                Venc.{" "}
                {new Date(nextPending.dueDate).toLocaleDateString("pt-BR", {
                  day: "2-digit",
                  month: "2-digit",
                })}
              </span>
            </div>
          )}
        </div>
      </div>

      {account.status === "active" && (
        <div className="mt-3">
          <div className="h-1.5 overflow-hidden rounded-full bg-app-bg">
            <div
              className="h-full rounded-full bg-brand transition-all"
              style={{
                width: `${(account.paidCount / totalInstallments) * 100}%`,
              }}
            />
          </div>
          <div className="mt-3">
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-negative/20 px-3 py-1.5 text-xs font-semibold text-negative hover:bg-negative/5"
            >
              <Trash2 className="h-3.5 w-3.5" /> Cancelar parcelamento
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

