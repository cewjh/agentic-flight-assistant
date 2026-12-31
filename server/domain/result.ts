export type ErrorCode =
  | "UNKNOWN_AIRPORT"
  | "NO_ROUTE"
  | "INVALID_INPUT"
  | "FLIGHT_NOT_FOUND"
  | "FLIGHT_CANCELLED"
  | "SALES_CLOSED"
  | "NO_SEATS"
  | "SAME_FLIGHT"
  | "ROUTE_MISMATCH"
  | "BOOKING_NOT_FOUND"
  | "BOOKING_CANCELLED"
  | "DEADLINE_PASSED"
  | "BOOKING_CHANGED"
  | "PRICE_CHANGED"
  | "REFUND_CHANGED"
  | "ACTION_NOT_FOUND"
  | "ACTION_EXPIRED"
  | "ACTION_REJECTED"
  | "ACTION_ALREADY_COMMITTED"
  | "ACTION_CONFLICT"
  | "INTERNAL_ERROR"
  | "SUMMARY_FAILED"
  | "UNAUTHENTICATED"
  | "FORBIDDEN_ORIGIN"
  | "TURNSTILE_REJECTED"
  | "TURNSTILE_UNAVAILABLE"
  | "SESSION_LIMIT_REACHED"
  | "SITE_LIMIT_REACHED";

export type Failure = {
  ok: false;
  code: ErrorCode;
  message: string;
  retryable: boolean;
  nextStep?: string;
};

export type Result<T> = { ok: true; data: T } | Failure;

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

export function fail(
  code: ErrorCode,
  message: string,
  { retryable = false, nextStep }: { retryable?: boolean; nextStep?: string } = {},
): Failure {
  return { ok: false, code, message, retryable, ...(nextStep && { nextStep }) };
}
