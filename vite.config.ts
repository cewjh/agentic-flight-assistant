import { cloudflare } from "@cloudflare/vite-plugin";
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig(({ command, isPreview, mode }) => ({
  plugins: [
    tailwindcss(),
    reactRouter(),
    cloudflare({
      viteEnvironment: { name: "ssr" },
      // AI Search has no local version, so the dev server reaches the account. The build (which
      // prerenders through a preview server) and CI must run without a Cloudflare login.
      remoteBindings: command === "serve" && !isPreview && !process.env.CI,
      // `pnpm dev:fake` starts from an empty database each time and leaves the usual one alone.
      ...(mode === "fake" && { persistState: { path: ".wrangler/fake" } }),
    }),
  ],
  resolve: { tsconfigPaths: true },
  // The chat loads on first use; finding these only then would reload the page in development.
  optimizeDeps: {
    include: [
      "agents/react",
      "@cloudflare/ai-chat/react",
      "@json-render/core",
      "@json-render/react",
      "@json-render/react/schema",
      "zod",
    ],
  },
}));
