import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, "VITE_");
  const apiTarget =
    process.env.VITE_API_PROXY || env.VITE_API_PROXY || "http://127.0.0.1:5100";

  return {
    plugins: [react(), tailwindcss()],
    // Tailwind runs through its Vite plugin. An inline config stops Vite from walking up to the
    // Next app's postcss.config.mjs, which needs the root node_modules.
    css: { postcss: {} },
    resolve: {
      alias: [
        { find: /^@\//, replacement: `${path.join(root, "src")}/` },
      ],
    },
    server: {
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
      proxy: {
        "/api": { target: apiTarget, changeOrigin: true, ws: true },
      },
    },
    preview: {
      host: "127.0.0.1",
      port: 4173,
      proxy: {
        "/api": { target: apiTarget, changeOrigin: true, ws: true },
      },
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      sourcemap: false,
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          manualChunks(id) {
            const norm = id.replace(/\\/g, "/");
            if (norm.includes("/node_modules/")) {
              if (
                norm.includes("/node_modules/react/") ||
                norm.includes("/node_modules/react-dom/") ||
                norm.includes("/node_modules/scheduler/") ||
                norm.includes("/node_modules/react-router/")
              ) {
                return "react";
              }
              if (
                norm.includes("/node_modules/radix-ui/") ||
                norm.includes("/node_modules/@radix-ui/") ||
                norm.includes("/node_modules/@floating-ui/") ||
                norm.includes("/node_modules/react-remove-scroll") ||
                norm.includes("/node_modules/react-style-singleton/") ||
                norm.includes("/node_modules/aria-hidden/") ||
                norm.includes("/node_modules/use-callback-ref/") ||
                norm.includes("/node_modules/use-sidecar/")
              ) {
                return "radix";
              }
              if (norm.includes("/node_modules/lucide-react/")) {
                return "icons";
              }
              if (
                norm.includes("/node_modules/sonner/") ||
                norm.includes("/node_modules/tailwind-merge/") ||
                norm.includes("/node_modules/clsx/") ||
                norm.includes("/node_modules/class-variance-authority/")
              ) {
                return "vendor";
              }
              return;
            }
            if (
              norm.includes("/src/components/ui/") ||
              norm.includes("/src/components/tf/") ||
              norm.includes("/src/components/setup/") ||
              norm.includes("/src/components/wanted/") ||
              norm.includes("/src/lib/") ||
              norm.includes("/src/hooks/")
            ) {
              return "shared";
            }
          },
        },
      },
    },
  };
});
