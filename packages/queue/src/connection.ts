import { getEnv } from "@autoposter/config";
import IORedis from "ioredis";

let sharedConnection: IORedis | null = null;

/** Koneksi Redis bersama untuk BullMQ (wajib maxRetriesPerRequest: null). */
export function getRedisConnection(): IORedis {
  if (!sharedConnection) {
    const { REDIS_URL } = getEnv("common");
    sharedConnection = new IORedis(REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
    sharedConnection.on("error", (error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(JSON.stringify({ level: "error", msg: "redis_connection_error", message }));
    });
  }
  return sharedConnection;
}

/** Buat koneksi mandiri (mis. untuk health check atau test). */
export function createRedisConnection(url?: string): IORedis {
  return new IORedis(url ?? getEnv("common").REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

export async function closeConnection(): Promise<void> {
  if (!sharedConnection) return;
  const connection = sharedConnection;
  sharedConnection = null;
  try {
    // Beri kesempatan QUIT yang rapi, tapi jangan menggantung bila Redis mati.
    await Promise.race([
      connection.quit(),
      new Promise<void>((resolve) =>
        setTimeout(() => {
          connection.disconnect();
          resolve();
        }, 2_000),
      ),
    ]);
  } catch {
    connection.disconnect();
  }
}
