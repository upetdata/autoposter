import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";
import { handleAuthRequest } from "@/server/auth/auth-rate-limit";

export const runtime = "nodejs";

const handlers = toNextJsHandler((request: Request) => getAuth().handler(request));

export async function GET(request: Request): Promise<Response> {
  return handleAuthRequest(request, () => handlers.GET(request));
}

export async function POST(request: Request): Promise<Response> {
  return handleAuthRequest(request, () => handlers.POST(request));
}
