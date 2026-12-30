import type { FlightView } from "../../server/domain/flights.ts";

const LOOK = {
  scheduled: ["Zamanında", "text-success"],
  delayed: ["Rötarlı", "text-warning"],
  departed: ["Kalktı", "text-muted"],
  landed: ["İndi", "text-muted"],
  cancelled: ["İptal", "text-danger"],
} as const;

export function FlightStatus({ status }: { status: FlightView["status"] }) {
  const [label, color] = LOOK[status];
  return (
    <span className={`inline-flex items-center gap-2 font-semibold ${color}`}>
      <span className="size-2 rounded-full bg-current" aria-hidden="true" />
      {label}
    </span>
  );
}
