import { PrismaPg } from "@prisma/adapter-pg";
import { getEnv } from "@autoposter/config";
import { PrismaClient } from "./generated/prisma/client";

export interface CreatePrismaClientOptions {
  /** Ukuran connection pool pg. Default 10 (web) / 5 (worker). */
  max?: number;
  connectionString?: string;
}

/** Factory PrismaClient dengan adapter pg. Pakai ini di worker atau skrip. */
export function createPrismaClient(options: CreatePrismaClientOptions = {}): PrismaClient {
  const connectionString = options.connectionString ?? getEnv("common").DATABASE_URL;
  const adapter = new PrismaPg({
    connectionString,
    max: options.max ?? 10,
  });
  return new PrismaClient({ adapter });
}

const globalForPrisma = globalThis as unknown as { __autoposterPrisma?: PrismaClient };

/** Singleton untuk web (aman terhadap hot reload dev). */
export function getPrisma(): PrismaClient {
  if (!globalForPrisma.__autoposterPrisma) {
    globalForPrisma.__autoposterPrisma = createPrismaClient({ max: 10 });
  }
  return globalForPrisma.__autoposterPrisma;
}

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = getPrisma();
    const value = Reflect.get(client as object, prop, receiver);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
