import { defineConfig } from "vite";
import { execSync } from "node:child_process";

/**
 * The commit this build was made from, plus when it was made. Shown on the main menu so a
 * build freshly installed on a phone can be told apart from whatever was there before —
 * exactly the question "which version is this?" that only matters during active iteration.
 * Computed at build time rather than kept in a version file, so it can never go stale: there
 * is nothing to remember to bump.
 */
function buildInfo() {
  let hash = "dev";
  try {
    hash = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    // No git available (e.g. a source archive without history). "dev" says so honestly.
  }
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  return `${hash} · ${stamp}`;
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
