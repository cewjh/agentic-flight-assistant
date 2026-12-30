import { index, layout, type RouteConfig, route } from "@react-router/dev/routes";

export default [
  layout("routes/site.tsx", [
    index("routes/home.tsx"),
    route("ucuslar", "routes/flights.tsx"),
    route("biletlerim", "routes/bookings.tsx"),
  ]),
  // Outside the layout: signing in is what the layout asks for.
  route("admin/giris", "routes/admin/login.ts"),
  route("admin/cikis", "routes/admin/logout.ts"),
  route("admin", "routes/admin/layout.tsx", [
    index("routes/admin/conversations.tsx"),
    route("konusma/:id", "routes/admin/conversation.tsx"),
    route("islemler", "routes/admin/tools.tsx"),
    route("dokumanlar", "routes/admin/documents.tsx"),
    route("ayarlar", "routes/admin/settings.tsx"),
  ]),
  route("api/session", "routes/api/session.ts"),
  route("api/pending-actions/:toolCallId", "routes/api/pending-action.ts"),
] satisfies RouteConfig;
