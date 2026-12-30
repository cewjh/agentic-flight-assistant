import { index, type RouteConfig, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("api/session", "routes/api/session.ts"),
  route("api/pending-actions/:toolCallId", "routes/api/pending-action.ts"),
] satisfies RouteConfig;
