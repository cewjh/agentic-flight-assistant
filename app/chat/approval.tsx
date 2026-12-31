import { useEffect, useState } from "react";
import type { PendingActionView } from "../../server/domain/pending-actions.ts";
import { POLICY } from "../../server/domain/policy.ts";
import { cityOf, formatClock, formatDay, formatMoney } from "../lib/format.ts";
import type { WritePart } from "./types.ts";

type Summary = Pick<
  PendingActionView,
  "kind" | "passengerName" | "fareType" | "bookingCode" | "price" | "fee" | "refund" | "amountDue"
> & { reason?: PendingActionView["reason"]; flight: FlightLine; newFlight?: FlightLine };
type FlightLine = Pick<
  PendingActionView["flight"],
  "flightNumber" | "origin" | "destination" | "departsAt"
>;

const TITLES = { book: "Bilet alımı", cancel: "Bilet iptali", change: "Tarih değişikliği" };
const REASONS: Record<NonNullable<PendingActionView["reason"]>, string> = {
  FLIGHT_CANCELLED_FULL_REFUND: "Uçuşu biz iptal ettiğimiz için kesinti yok.",
  DELAY_FULL_REFUND: `Rötar ${POLICY.fullRefundDelayMin / 60} saat veya daha uzun olduğu için kesinti yok.`,
  FLEX_FULL_REFUND: "Flex bilette iptal kesintisi yok.",
  BASIC_CANCEL_FEE: "Basic bilette iptal kesintisi uygulanır.",
  FLIGHT_CANCELLED_FREE_CHANGE: "Uçuşu biz iptal ettiğimiz için değişiklik ücreti yok.",
  DELAY_FREE_CHANGE: `Rötar ${POLICY.fullRefundDelayMin / 60} saat veya daha uzun olduğu için değişiklik ücreti yok.`,
  FLEX_FREE_CHANGE: "Flex bilette değişiklik ücreti yok.",
  BASIC_CHANGE_FEE: "Basic bilette değişiklik ücreti alınır.",
};

function Flight({ label, flight }: { label?: string; flight: FlightLine }) {
  return (
    <p>
      {label && <span className="mr-2 text-muted">{label}</span>}
      <strong>
        {cityOf(flight.origin)} – {cityOf(flight.destination)}
      </strong>
      <span className="block">
        {formatDay(flight.departsAt)}, {formatClock(flight.departsAt)} ({flight.flightNumber})
      </span>
    </p>
  );
}

/** What the user approves. Every value comes from the stored action, never from the model. */
export function ActionSummary({ action }: { action: Summary }) {
  const { kind, flight, newFlight, price, fee, refund, amountDue, reason } = action;
  const rows: [string, string][] =
    kind === "book"
      ? []
      : kind === "cancel"
        ? [
            ["Ödenen", formatMoney(price)],
            ["Kesinti", formatMoney(fee)],
          ]
        : [
            ["Değişiklik ücreti", formatMoney(fee)],
            ["Ücret farkı", formatMoney(amountDue - fee)],
          ];
  const total: [string, number] =
    kind === "cancel" ? ["İade edilecek", refund] : ["Ödenecek", amountDue];
  return (
    <>
      <h3 className="text-lg">{TITLES[kind]}</h3>
      <div className="mt-3 space-y-2">
        <Flight label={newFlight && "Şu anki"} flight={flight} />
        {newFlight && <Flight label="Yeni" flight={newFlight} />}
        <p className="text-sm text-muted">
          {action.passengerName}, {action.fareType === "flex" ? "Flex" : "Basic"} bilet
          {action.bookingCode && `, ${action.bookingCode}`}
        </p>
      </div>
      <dl className="tabular mt-4 grid grid-cols-[1fr_auto] gap-y-1 border-line border-t pt-3">
        {rows.map(([name, value]) => (
          <div key={name} className="col-span-2 flex justify-between text-sm">
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        <dt className="self-end font-semibold">{total[0]}</dt>
        <dd className="wide text-xl font-bold text-deep">{formatMoney(total[1])}</dd>
      </dl>
      {reason && <p className="mt-2 text-sm text-muted">{REASONS[reason]}</p>}
    </>
  );
}

const APPROVE = {
  book: "Onayla ve bileti al",
  cancel: "Onayla ve iptal et",
  change: "Onayla ve değiştir",
};
export const cardClass = "rounded-card border border-line bg-white p-4";

function useStoredAction(toolCallId: string) {
  const [state, setState] = useState<{ action?: PendingActionView; failed?: boolean }>({});
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` repeats the request
  useEffect(() => {
    const abort = new AbortController();
    fetch(`/api/pending-actions/${encodeURIComponent(toolCallId)}`, { signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const { data } = (await response.json()) as { data: PendingActionView };
        setState({ action: data });
      })
      .catch(() => {
        if (!abort.signal.aborted) setState({ failed: true });
      });
    return () => abort.abort();
  }, [toolCallId, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

function useExpired(expiresAt?: number) {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (expiresAt === undefined) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [expiresAt]);
  return expired;
}

/** The card that waits for the user's decision, and what is left of it afterwards. */
export function ApprovalCard({
  part,
  isLast,
  onAnswer,
}: {
  part: WritePart;
  /** A new message closes the cards before it, also on the server. */
  isLast: boolean;
  onAnswer: (approvalId: string, approved: boolean) => void;
}) {
  const { action, failed, retry } = useStoredAction(part.toolCallId);
  const expired = useExpired(action?.expiresAt) || action?.status === "expired";
  const open = part.state === "approval-requested";

  const answerable = open && isLast && !expired && action?.status === "pending";

  if (failed) {
    return open ? (
      <div className={cardClass}>
        <p>İşlemin ayrıntıları yüklenemedi. Görmeden onaylamayın.</p>
        <button type="button" onClick={retry} className="mt-2 font-semibold text-ocean underline">
          Yeniden yükle
        </button>
      </div>
    ) : null;
  }
  if (!action) return <div className={`${cardClass} h-56 animate-pulse`} aria-hidden="true" />;

  return (
    <section
      aria-label={TITLES[action.kind]}
      className={`${cardClass} ${answerable ? "border-2 border-ocean" : ""}`}
    >
      <ActionSummary action={action} />
      {answerable && (
        <>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onAnswer(part.approval.id, true)}
              className="grow rounded-control bg-ocean px-4 py-2.5 font-bold text-white hover:bg-deep"
            >
              {APPROVE[action.kind]}
            </button>
            <button
              type="button"
              onClick={() => onAnswer(part.approval.id, false)}
              className="rounded-control border border-ocean px-4 py-2.5 font-semibold text-ocean hover:bg-surface"
            >
              Vazgeç
            </button>
          </div>
          <p className="mt-2 text-sm text-muted">
            Siz onaylamadan hiçbir şey değişmez. Son onay saati {formatClock(action.expiresAt)}.
          </p>
        </>
      )}
      {open && expired && (
        <p className="mt-4 font-semibold text-warning">
          Onay süresi doldu, hiçbir şey değişmedi. İsterseniz işlemi yeniden isteyin.
        </p>
      )}
      {open && !expired && !answerable && (
        <p className="mt-4 font-semibold text-muted">
          {action.status === "committed"
            ? "Bu işlem daha önce onaylandı."
            : "Bu kart artık geçerli değil, hiçbir şey değişmedi. İsterseniz işlemi yeniden isteyin."}
        </p>
      )}
    </section>
  );
}
