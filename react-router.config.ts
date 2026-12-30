import type { Config } from "@react-router/dev/config";

export default {
  ssr: true,
  // The landing page is static, so it never spends Worker CPU time.
  prerender: ["/"],
} satisfies Config;
