import type { ReactNode } from "react";

export const buttonClass =
  "rounded-control bg-ocean px-4 py-2.5 font-bold text-white hover:bg-deep disabled:bg-muted";
export const inputClass = "w-full rounded-control border border-muted bg-white px-3 py-2.5";

const moment = new Intl.DateTimeFormat("tr-TR", {
  timeZone: "Europe/Istanbul",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
export const formatMoment = (instant: number) => moment.format(instant);

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="mt-6 overflow-x-auto">
      <table className="tabular w-full text-left [&_td]:border-line [&_td]:border-t [&_td]:py-3 [&_td]:pr-6">
        <thead className="text-sm text-muted">
          <tr>
            {head.map((label) => (
              <th key={label} className="pr-6 pb-2 font-normal">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
