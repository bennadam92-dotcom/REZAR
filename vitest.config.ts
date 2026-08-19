import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const resolve = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      // Même alias que apps/web/tsconfig.json : sans lui, Vitest ne résout
      // pas les imports internes de l'application Next.
      "@/": `${resolve("./apps/web/src")}/`,
      "@rezar/core": resolve("./packages/core/src/index.ts"),
      "@rezar/db": resolve("./packages/db/src/index.ts"),
      "@rezar/voice": resolve("./packages/voice/src/index.ts"),
      "@rezar/audio": resolve("./packages/audio/src/index.ts"),
      "@rezar/storage": resolve("./packages/storage/src/index.ts"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    environment: "node",
  },
});
