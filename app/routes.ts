import { index, layout, type RouteConfig, route } from "@react-router/dev/routes";

export default [
  layout("routes/site.tsx", [
    index("routes/home.tsx"),
    route("flights", "routes/flights.tsx"),
    route("bookings", "routes/bookings.tsx"),
  ]),
  // Outside the layout: signing in is what the layout asks for.
  route("admin/login", "routes/admin/login.ts"),
  route("admin/logout", "routes/admin/logout.ts"),
  route("admin", "routes/admin/layout.tsx", [
    index("routes/admin/conversations.tsx"),
    route("conversations/:id", "routes/admin/conversation.tsx"),
    route("tools", "routes/admin/tools.tsx"),
    route("documents", "routes/admin/documents.tsx"),
    route("settings", "routes/admin/settings.tsx"),
  ]),
  route("api/session", "routes/api/session.ts"),
  route("api/conversations", "routes/api/conversations.ts"),
  route("api/pending-actions/:toolCallId", "routes/api/pending-action.ts"),
] satisfies RouteConfig;
