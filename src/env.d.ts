// Ambient declarations for build-time constants injected by vite.config.js's `define`.
// Not a runtime module — nothing here is imported, tsc reads it for the type only.

/** Short git commit hash and build timestamp. See vite.config.js's buildInfo(). */
declare const __BUILD_INFO__: string;
