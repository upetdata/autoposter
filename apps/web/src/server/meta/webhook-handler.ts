import { AppError } from "@autoposter/core";
import { getPrisma, type Prisma, type PrismaClient } from "@autoposter/db";
import { getEnv } from "@autoposter/config";
import {
  META_WEBHOOK_SIGNATURE_HEADER,
  parseMetaWebhookPayload,
  verifyMetaWebhookSignature,
  type MetaWebhookEvent,
} from "@autoposter/meta";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { notify } from "@/server/notifications/service";

type DbClient = PrismaClient | Prisma.TransactionClient;

interface WebhookDeps {
  db?: DbClient;
  now?: Date;
  verifyToken?: string;
  appSecret?: string;
  notifyFn?: typeof notify;
}

interface ProcessResult {
  changed: boolean;
  heldSchedules: number;
}

function readHeader(request: Request, name: string): string | null {
  return request.headers.get(name) ?? request.headers.get(name.toLowerCase());
}

async function processEvent(
  event: MetaWebhookEvent,
  deps: Required<Pick<WebhookDeps, "notifyFn">> & { db: DbClient; now: Date },
): Promise<ProcessResult> {
  const { db, now, notifyFn } = deps;
  const accounts = await db.metaAccount.findMany({
    where: { fbUserId: event.fbUserId },
    select: { id: true, workspaceId: true, fbUserName: true, status: true },
  });
  if (accounts.length === 0) return { changed: false, heldSchedules: 0 };

  let changed = false;
  let heldSchedules = 0;

  for (const account of accounts) {
    const result = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${account.workspaceId}, 0))`;

      const current = await tx.metaAccount.findUnique({
        where: { id: account.id },
        select: {
          id: true,
          workspaceId: true,
          fbUserName: true,
          status: true,
          userTokenCiphertext: true,
          userTokenIv: true,
          userTokenTag: true,
        },
      });
      if (!current) return { changed: false, heldSchedules: 0, pageNames: [] as string[] };

      const pages = await tx.facebookPage.findMany({
        where: { workspaceId: current.workspaceId, metaAccountId: current.id },
        select: {
          id: true,
          name: true,
          status: true,
          pageTokenCiphertext: true,
          pageTokenIv: true,
          pageTokenTag: true,
        },
      });
      const pageIds = pages.map((page) => page.id);

      const accountNeedsUpdate =
        current.status !== "REVOKED" ||
        current.userTokenCiphertext !== "" ||
        current.userTokenIv !== "" ||
        current.userTokenTag !== "";

      const pagesToUpdate = pages.filter(
        (page) =>
          page.status !== "NEEDS_RECONNECT" ||
          page.pageTokenCiphertext !== "" ||
          page.pageTokenIv !== "" ||
          page.pageTokenTag !== "",
      );

      let held = 0;
      if (pageIds.length > 0) {
        const heldResult = await tx.pageSchedule.updateMany({
          where: { workspaceId: current.workspaceId, pageId: { in: pageIds }, status: "SCHEDULED" },
          data: { status: "HELD", nextAttemptAt: null },
        });
        held = heldResult.count;
      }

      if (accountNeedsUpdate) {
        await tx.metaAccount.update({
          where: { id: current.id },
          data: {
            status: "REVOKED",
            userTokenCiphertext: "",
            userTokenIv: "",
            userTokenTag: "",
            lastCheckedAt: now,
          },
        });
      }

      if (pagesToUpdate.length > 0) {
        await tx.facebookPage.updateMany({
          where: { id: { in: pagesToUpdate.map((page) => page.id) } },
          data: {
            status: "NEEDS_RECONNECT",
            pageTokenCiphertext: "",
            pageTokenIv: "",
            pageTokenTag: "",
          },
        });
      }

      const didChange = accountNeedsUpdate || pagesToUpdate.length > 0 || held > 0;
      if (!didChange) return { changed: false, heldSchedules: 0, pageNames: [] as string[] };

      const action =
        event.type === "data_deletion"
          ? AUDIT_ACTIONS.META_DATA_DELETION_RECEIVED
          : AUDIT_ACTIONS.META_WEBHOOK_DEAUTHORIZED;

      await writeAuditLog(
        {
          workspaceId: current.workspaceId,
          actorUserId: null,
          action,
          entityType: "meta_account",
          entityId: current.id,
          metadata: {
            source: "meta_webhook",
            eventType: event.type,
            fbUserId: event.fbUserId,
            accountName: current.fbUserName,
            pagesAffected: pageIds.length,
            schedulesHeld: held,
          },
        },
        { db: tx },
      );

      return {
        changed: true,
        heldSchedules: held,
        pageNames: pages.map((page) => page.name),
      };
    });

    if (!result.changed) continue;
    changed = true;
    heldSchedules += result.heldSchedules;

    try {
      await notifyFn({
        type: "NEEDS_RECONNECT",
        workspaceId: account.workspaceId,
        entityId: account.id,
        accountName: account.fbUserName,
        pageName: result.pageNames.length === 1 ? result.pageNames[0] : null,
      });
    } catch (error) {
      // Jangan gagalkan webhook; status/token sudah diamankan.
      console.error(
        JSON.stringify({
          level: "error",
          msg: "meta_webhook_notify_failed",
          eventType: event.type,
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
    }
  }

  return { changed, heldSchedules };
}

export async function handleMetaWebhookGet(request: Request, deps: WebhookDeps = {}): Promise<Response> {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const verifyToken = deps.verifyToken ?? getEnv("common").META_WEBHOOK_VERIFY_TOKEN;

  if (mode === "subscribe" && token && challenge && token === verifyToken) {
    return new Response(challenge, {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function handleMetaWebhookPost(request: Request, deps: WebhookDeps = {}): Promise<Response> {
  const rawBody = await request.text();
  const signatureHeader = readHeader(request, META_WEBHOOK_SIGNATURE_HEADER);
  const appSecret = deps.appSecret ?? getEnv("common").META_APP_SECRET;
  const valid = verifyMetaWebhookSignature({ rawBody, signatureHeader, appSecret });
  if (!valid) {
    return Response.json({ error: { code: "INVALID_SIGNATURE" } }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    // Signature valid tapi body bukan JSON yang bisa diparse: ack agar Meta tidak retry liar.
    return Response.json({ ok: true }, { status: 200 });
  }

  const events = parseMetaWebhookPayload(payload);
  const db = deps.db ?? getPrisma();
  const now = deps.now ?? new Date();
  const notifyFn = deps.notifyFn ?? notify;

  for (const event of events) {
    try {
      await processEvent(event, { db, now, notifyFn });
    } catch (error) {
      // Idempotent handler: log internal, tetap 200 agar Meta tidak retry tanpa akhir.
      console.error(
        JSON.stringify({
          level: "error",
          msg: "meta_webhook_event_failed",
          eventType: event.type,
          error: error instanceof Error ? error.name : "unknown",
          code: error instanceof AppError ? error.code : undefined,
        }),
      );
    }
  }

  return Response.json({ ok: true }, { status: 200 });
}
