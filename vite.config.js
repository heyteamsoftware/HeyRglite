import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  server: { host: true, port: 5173 },
  build: {
    outDir: "dist",
    target: "es2022",
    // The Android shell loads from file://, so relative paths and no inlining surprises.
    assetsInlineLimit: 0,
  },
});
