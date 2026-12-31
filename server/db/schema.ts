// Money is an integer in kuruş. Timestamps are UTC epoch milliseconds.
import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, unique } from "drizzle-orm/sqlite-core";

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    activeConversationId: text("active_conversation_id"),
    messageCount: integer("message_count").notNull().default(0),
    countDate: text("count_date"),
    createdAt: integer("created_at").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
  },
  (t) => [
    // Covers the site-wide daily total.
    index("sessions_count_date_idx").on(t.countDate, t.messageCount),
    index("sessions_last_seen_idx").on(t.lastSeenAt),
  ],
);

export const conversations = sqliteTable(
  "conversations",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    messageCount: integer("message_count").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
  },
  (t) => [
    index("conversations_session_idx").on(t.sessionId),
    index("conversations_last_seen_idx").on(t.lastSeenAt),
  ],
);

export const flightSchedules = sqliteTable(
  "flight_schedules",
  {
    flightNumber: text("flight_number").primaryKey(),
    origin: text("origin").notNull(),
    destination: text("destination").notNull(),
    /** "HH:MM", Europe/Istanbul local time. */
    departureTime: text("departure_time").notNull(),
    durationMin: integer("duration_min").notNull(),
    /** ISO weekday digits, Monday = 1. */
    weekdays: text("weekdays").notNull(),
    basePrice: integer("base_price").notNull(),
    capacity: integer("capacity").notNull(),
    demoDelayMin: integer("demo_delay_min").notNull().default(0),
  },
  (t) => [index("flight_schedules_route_idx").on(t.origin, t.destination)],
);

export const flights = sqliteTable(
  "flights",
  {
    id: text("id").primaryKey(),
    flightNumber: text("flight_number")
      .notNull()
      .references(() => flightSchedules.flightNumber),
    departsAt: integer("departs_at").notNull(),
    arrivesAt: integer("arrives_at").notNull(),
    status: text("status", { enum: ["scheduled", "cancelled"] }).notNull(),
    delayMin: integer("delay_min").notNull(),
    priceBasic: integer("price_basic").notNull(),
    priceFlex: integer("price_flex").notNull(),
    seatsLeft: integer("seats_left").notNull(),
  },
  (t) => [
    unique("flights_number_departure_unique").on(t.flightNumber, t.departsAt),
    check("flights_status_check", sql`${t.status} in ('scheduled', 'cancelled')`),
    check("flights_seats_check", sql`${t.seatsLeft} >= 0`),
  ],
);

export const bookings = sqliteTable(
  "bookings",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull().unique(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    flightId: text("flight_id")
      .notNull()
      .references(() => flights.id),
    passengerName: text("passenger_name").notNull(),
    fareType: text("fare_type", { enum: ["basic", "flex"] }).notNull(),
    pricePaid: integer("price_paid").notNull(),
    status: text("status", { enum: ["active", "cancelled"] }).notNull(),
    holdsSeat: integer("holds_seat", { mode: "boolean" }).notNull(),
    version: integer("version").notNull(),
  },
  (t) => [
    index("bookings_session_idx").on(t.sessionId),
    check("bookings_fare_check", sql`${t.fareType} in ('basic', 'flex')`),
    check("bookings_status_check", sql`${t.status} in ('active', 'cancelled')`),
  ],
);

export const pendingActions = sqliteTable(
  "pending_actions",
  {
    id: text("id").primaryKey(),
    toolCallId: text("tool_call_id").notNull().unique(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["book", "cancel", "change"] }).notNull(),
    argsJson: text("args_json").notNull(),
    bookingId: text("booking_id").references(() => bookings.id, { onDelete: "cascade" }),
    bookingVersion: integer("booking_version"),
    flightId: text("flight_id").references(() => flights.id),
    amount: integer("amount").notNull(),
    status: text("status", { enum: ["pending", "committed", "rejected"] }).notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [
    index("pending_actions_session_idx").on(t.sessionId),
    index("pending_actions_booking_idx").on(t.bookingId),
    check("pending_actions_kind_check", sql`${t.kind} in ('book', 'cancel', 'change')`),
    check("pending_actions_status_check", sql`${t.status} in ('pending', 'committed', 'rejected')`),
  ],
);

export const actionReceipts = sqliteTable(
  "action_receipts",
  {
    pendingActionId: text("pending_action_id")
      .primaryKey()
      .references(() => pendingActions.id, { onDelete: "cascade" }),
    // No foreign key: the receipt is inserted before a new booking in the same batch.
    bookingId: text("booking_id").notNull(),
    bookingVersion: integer("booking_version").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [unique("action_receipts_booking_version_unique").on(t.bookingId, t.bookingVersion)],
);

export const toolEvents = sqliteTable(
  "tool_events",
  {
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id"),
    tool: text("tool").notNull(),
    ok: integer("ok", { mode: "boolean" }).notNull(),
    code: text("code"),
    durationMs: integer("duration_ms").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("tool_events_session_idx").on(t.sessionId),
    index("tool_events_conversation_idx").on(t.conversationId),
    index("tool_events_created_idx").on(t.createdAt),
  ],
);

export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const adminLoginAttempts = sqliteTable(
  "admin_login_attempts",
  {
    ipHash: text("ip_hash").notNull(),
    attemptedAt: integer("attempted_at").notNull(),
  },
  (t) => [index("admin_login_attempts_ip_idx").on(t.ipHash, t.attemptedAt)],
);

export const kbDocuments = sqliteTable(
  "kb_documents",
  {
    key: text("key").primaryKey(),
    aiSearchId: text("ai_search_id"),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    contentHash: text("content_hash").notNull(),
    source: text("source", { enum: ["repo", "upload"] }).notNull(),
    status: text("status", { enum: ["ready", "indexing", "failed"] }).notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check("kb_documents_source_check", sql`${t.source} in ('repo', 'upload')`),
    check("kb_documents_status_check", sql`${t.status} in ('ready', 'indexing', 'failed')`),
    index("kb_documents_status_idx").on(t.status, t.source, t.key),
  ],
);
