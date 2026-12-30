/**
 * What may be logged about an error. Drizzle puts bound values such as names into its messages, and
 * model errors carry the whole conversation, so the error object itself is never logged.
 */
export function describeError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { type: typeof error };
  if (error.message.startsWith("Failed query:")) {
    return { name: "DatabaseError", cause: describeError(error.cause) };
  }
  const { statusCode } = error as { statusCode?: number };
  return {
    name: error.name,
    message: error.message,
    ...(statusCode && { statusCode }),
    stack: error.stack?.split("\n").slice(1, 6).join("\n"),
  };
}

export function logError(event: string, error: unknown, details: Record<string, unknown> = {}) {
  console.error(event, { ...details, error: describeError(error) });
}
