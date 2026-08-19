import { defineConfig } from "vite";
import { readFileSync } from "node:fs";

/**
 * The version shown on the main menu, read straight from package.json so there is nothing
 * to remember to bump in two places at once.
 */
function buildInfo() {
  const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
  return `Ver.${pkg.version}`;
}

export default defineConfig({
  base: "./",
  server: { host: true, port: 5173 },
  define: {
    __BUILD_INFO__: JSON.stringify(buildInfo()),
  },
  build: {
    outDir: "dist",
    target: "es2022",
    // The Android shell loads from file://, so relative paths and no inlining surprises.
    assetsInlineLimit: 0,
  },
});
