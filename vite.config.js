import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("@xterm")) return "xterm";
          if (id.includes("glisse")) return "glisse";
          if (
            id.includes("/react/") ||
            id.includes("/react-dom/") ||
            id.includes("/scheduler/")
          ) {
            return "react";
          }
          if (
            id.includes("markdown-it") ||
            id.includes("linkify-it") ||
            id.includes("mdurl") ||
            id.includes("uc.micro") ||
            id.includes("entities") ||
            id.includes("punycode")
          ) {
            return "markdown";
          }
          if (id.includes("lucide")) return "icons";
          return "vendor";
        },
      },
    },
  },
});
