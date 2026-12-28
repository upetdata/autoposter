import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { config as loadDotenv } from "dotenv";
import { defineConfig } from "prisma/config";

// Muat .env dari root monorepo (jika ada) tanpa menimpa env proses.
let dir = resolve(import.meta.dirname);
for (let i = 0; i < 6; i += 1) {
  const candidate = join(dir, ".env");
  if (existsSync(candidate)) {
    loadDotenv({ path: candidate, override: false, quiet: true });
    break;
  }
  const parent = dirname(dir);
  if (parent === dir) break;
  dir = parent;
}

const databaseUrl = process.env.DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx src/seed.ts",
  },
  // Tidak di-hardcode: generate/validate tetap jalan tanpa env, migrate butuh DATABASE_URL.
  ...(databaseUrl ? { datasource: { url: databaseUrl } } : {}),
});
