import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    client: "src/client/index.ts",
    server: "src/server/index.ts",
    "adapters/memory": "src/adapters/memory/index.ts",
    "adapters/postgres": "src/adapters/postgres/index.ts",
    "adapters/mysql": "src/adapters/mysql/index.ts",
    "adapters/supabase": "src/adapters/supabase/index.ts",
    "adapters/prisma": "src/adapters/prisma/index.ts",
    "adapters/drizzle": "src/adapters/drizzle/index.ts",
    "adapters/mongodb": "src/adapters/mongodb/index.ts",
    "integrations/github": "src/integrations/github/index.ts",
  },
  format: ["esm", "cjs"],
  target: "es2022",
  platform: "neutral",
  dts: true,
  splitting: true,
  sourcemap: true,
  clean: true,
  external: [/^node:/, "drizzle-orm", "mongodb", "@supabase/supabase-js"],
});
