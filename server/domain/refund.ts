import { POLICY } from "./policy.ts";

export type FareType = "basic" | "flex";

export type RefundReason =
  "FLIGHT_CANCELLED_FULL_REFUND" | "DELAY_FULL_REFUND" | "FLEX_FULL_REFUND" | "BASIC_CANCEL_FEE";
export type ChangeReason = "FLEX_FREE_CHANGE" | "BASIC_CHANGE_FEE";

export function calculateRefund(input: {
  pricePaid: number;
  fareType: FareType;
  delayMin: number;
  flightCancelled: boolean;
}): { refund: number; fee: number; reason: RefundReason } {
  const { pricePaid, fareType, delayMin, flightCancelled } = input;
  if (flightCancelled) {
    return { refund: pricePaid, fee: 0, reason: "FLIGHT_CANCELLED_FULL_REFUND" };
  }
  if (delayMin >= POLICY.fullRefundDelayMin) {
    return { refund: pricePaid, fee: 0, reason: "DELAY_FULL_REFUND" };
  }
  if (fareType === "flex") return { refund: pricePaid, fee: 0, reason: "FLEX_FULL_REFUND" };
  // The fee is rounded down to a whole kuruş, so the odd kuruş goes to the passenger.
  const fee = Math.floor((pricePaid * POLICY.basicCancelFeePercent) / 100);
  return { refund: pricePaid - fee, fee, reason: "BASIC_CANCEL_FEE" };
}

/** A cheaper new flight is not refunded, so the ticket keeps its old value. */
export function calculateChange(input: {
  pricePaid: number;
  fareType: FareType;
  newPrice: number;
}): {
  fee: number;
  fareDifference: number;
  amountDue: number;
  newPricePaid: number;
  reason: ChangeReason;
} {
  const { pricePaid, fareType, newPrice } = input;
  const fee = fareType === "flex" ? POLICY.flexChangeFee : POLICY.basicChangeFee;
  const fareDifference = Math.max(0, newPrice - pricePaid);
  return {
    fee,
    fareDifference,
    amountDue: fee + fareDifference,
    newPricePaid: pricePaid + fareDifference,
    reason: fareType === "flex" ? "FLEX_FREE_CHANGE" : "BASIC_CHANGE_FEE",
  };
}
