import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface HealthPayload {
  status: "ok" | "degraded";
  service: "worker";
  version: string;
  uptimeSeconds: number;
}

export interface HealthServer {
  server: Server;
  port: number;
  close(): Promise<void>;
}

export interface HealthServerOptions {
  port: number;
  version: string;
  getHealth?: () => Omit<HealthPayload, "service" | "version" | "uptimeSeconds">;
}

/** HTTP server internal worker. Hanya GET /health yang dilayani. */
export async function startHealthServer(options: HealthServerOptions): Promise<HealthServer> {
  const server = createServer((req, res) => {
    const url = req.url?.split("?")[0];
    if (req.method === "GET" && url === "/health") {
      const base = options.getHealth?.() ?? { status: "ok" as const };
      const payload: HealthPayload = {
        ...base,
        service: "worker",
        version: options.version,
        uptimeSeconds: Math.round(process.uptime()),
      };
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(payload));
      return;
    }
    res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "0.0.0.0", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo | null;
  return {
    server,
    port: address?.port ?? options.port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections?.();
      }),
  };
}
