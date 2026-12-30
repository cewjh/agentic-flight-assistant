import { index, layout, type RouteConfig, route } from "@react-router/dev/routes";

export default [
  layout("routes/site.tsx", [
    index("routes/home.tsx"),
    route("ucuslar", "routes/flights.tsx"),
    route("biletlerim", "routes/bookings.tsx"),
  ]),
  route("api/session", "routes/api/session.ts"),
  route("api/pending-actions/:toolCallId", "routes/api/pending-action.ts"),
] satisfies RouteConfig;
