// The only place for refund, fee and deadline numbers. kb/ documents must state the same values.
import { MINUTE_MS } from "./time.ts";

export const POLICY = {
  /** Share of a Basic ticket kept on cancellation. */
  basicCancelFeePercent: 25,
  /** From this delay on, any fare is refunded in full. */
  fullRefundDelayMin: 180,
  /** Cancelling and changing close this long before departure. */
  changeCutoffMs: 120 * MINUTE_MS,
  basicChangeFee: 30_000,
  flexChangeFee: 0,
  approvalTtlMs: 10 * MINUTE_MS,
} as const;

/** Exactly at the cutoff is still allowed. `departsAt` is the delayed (expected) departure. */
export function isChangeWindowOpen(departsAt: number, now: number): boolean {
  return departsAt - now >= POLICY.changeCutoffMs;
}
