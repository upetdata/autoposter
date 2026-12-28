import {
  handleMetaWebhookGet,
  handleMetaWebhookPost,
} from "@/server/meta/webhook-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return handleMetaWebhookGet(request);
}

export async function POST(request: Request): Promise<Response> {
  return handleMetaWebhookPost(request);
}
