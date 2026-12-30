import type { FlightView } from "../../server/domain/flights.ts";

const LOOK = {
  scheduled: ["Zamanında", "text-iyi"],
  delayed: ["Rötarlı", "text-uyari"],
  departed: ["Kalktı", "text-gri"],
  landed: ["İndi", "text-gri"],
  cancelled: ["İptal", "text-hata"],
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
