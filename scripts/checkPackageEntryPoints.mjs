import { createRequire } from "node:module";

// Loads every built entry point the way a host app would, by package name.
const ENTRY_POINTS = {
  quicktix: "QuickTixError",
  "quicktix/client": "createQuickTixClient",
  "quicktix/server": "createQuickTixServer",
  "quicktix/adapters/memory": "createQuickTixMemoryAdapter",
  "quicktix/adapters/postgres": "createQuickTixPostgresAdapter",
  "quicktix/adapters/mysql": "createQuickTixMysqlAdapter",
  "quicktix/adapters/supabase": "createQuickTixSupabaseAdapter",
  "quicktix/adapters/prisma": "createQuickTixPrismaAdapter",
  "quicktix/adapters/drizzle": "createQuickTixDrizzleAdapter",
  "quicktix/adapters/mongodb": "createQuickTixMongodbAdapter",
  "quicktix/integrations/github": "createQuickTixGithubIssueSync",
};

const require = createRequire(import.meta.url);

for (const [entryPoint, exportName] of Object.entries(ENTRY_POINTS)) {
  const loadedModules = [await import(entryPoint), require(entryPoint)];
  for (const loaded of loadedModules) {
    if (typeof loaded[exportName] === "function") continue;
    throw new Error(`${entryPoint} does not export ${exportName}`);
  }
}

console.log("Every entry point loads as ESM and CommonJS");
