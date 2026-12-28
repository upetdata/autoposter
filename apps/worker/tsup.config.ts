import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node24",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  // Workspace dibundel karena exports-nya menunjuk source TS.
  noExternal: [/^@autoposter\//],
  splitting: false,
  external: ["dotenv", "pg", /^@prisma\//, "bullmq", "ioredis", "zod"],
});
