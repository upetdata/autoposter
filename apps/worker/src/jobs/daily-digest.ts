import type IORedis from "ioredis";
import { can, type WorkspaceRole } from "@autoposter/core";
import { getPrisma, type PrismaClient } from "@autoposter/db";
import { dailyDigestTemplate } from "@autoposter/email";
import { enqueueEmail } from "@autoposter/queue";

const DAY_MS = 24 * 60 * 60 * 1000;
const DIGEST_CLAIM_TTL_SECONDS = 172_800;
const FALLBACK_TIMEZONE = "Asia/Jakarta";
const DIGEST_HOUR = 8;

export interface DailyDigestDeps {
  db?: PrismaClient;
  redis?: Pick<IORedis, "set" | "del">;
  now?: Date;
  appUrl?: string;
  workspaceId?: string;
  enqueueEmailFn?: typeof enqueueEmail;
}

export interface DailyDigestResult {
  workspacesConsidered: number;
  usersEnqueued: number;
  claimsSkipped: number;
  failed: number;
}

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

export function localTimeParts(
  date: Date,
  timezone: string,
): { hour: number; localDate: string } {
  let timeZone = timezone;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone }).format(date);
  } catch {
    timeZone = FALLBACK_TIMEZONE;
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const rawHour = Number(get("hour"));
  return {
    hour: rawHour === 24 ? 0 : rawHour,
    localDate: `${year}-${month}-${day}`,
  };
}

function resolveAppUrl(explicit?: string): string {
  const raw = explicit ?? process.env.APP_URL ?? "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

export async function runDailyDigest(
  deps: DailyDigestDeps = {},
): Promise<DailyDigestResult> {
  const db = deps.db ?? getPrisma();
  if (!deps.redis) {
    throw new Error("Redis connection is required for daily digest");
  }
  const redis = deps.redis;
  const now = deps.now ?? new Date();
  const appUrl = resolveAppUrl(deps.appUrl);
  const enqueueEmailFn = deps.enqueueEmailFn ?? enqueueEmail;
  const since = new Date(now.getTime() - DAY_MS);
  const until = new Date(now.getTime() + DAY_MS);

  const workspaces = await db.workspace.findMany({
    where: {
      deletedAt: null,
      ...(deps.workspaceId ? { id: deps.workspaceId } : {}),
      members: {
        some: { user: { notificationPreference: { is: { dailyDigest: true } } } },
      },
    },
    select: {
      id: true,
      name: true,
      timezone: true,
      members: {
        where: { user: { notificationPreference: { is: { dailyDigest: true } } } },
        select: {
          userId: true,
          role: true,
          user: { select: { id: true, name: true, email: true } },
        },
      },
    },
  });

  const result: DailyDigestResult = {
    workspacesConsidered: 0,
    usersEnqueued: 0,
    claimsSkipped: 0,
    failed: 0,
  };

  for (const workspace of workspaces) {
    result.workspacesConsidered += 1;
    const { hour, localDate } = localTimeParts(now, workspace.timezone);
    if (hour !== DIGEST_HOUR) continue;
    if (workspace.members.length === 0) continue;

    for (const member of workspace.members) {
      if (!member.user.email) continue;
      const claimKey = `digest:${workspace.id}:${member.userId}:${localDate}`;
      const claimed = await redis.set(
        claimKey,
        "1",
        "EX",
        DIGEST_CLAIM_TTL_SECONDS,
        "NX",
      );
      if (claimed !== "OK") {
        result.claimsSkipped += 1;
        continue;
      }

      try {
        const role = member.role as WorkspaceRole;
        const [publishedCount, failedCount, upcomingSchedules, pendingApprovals, needsReconnectPages] =
          await Promise.all([
            db.publishAttempt.count({
              where: {
                workspaceId: workspace.id,
                outcome: "SUCCESS",
                createdAt: { gte: since, lte: now },
              },
            }),
            db.publishAttempt.count({
              where: {
                workspaceId: workspace.id,
                outcome: "PERMANENT_ERROR",
                createdAt: { gte: since, lte: now },
              },
            }),
            db.pageSchedule.count({
              where: {
                workspaceId: workspace.id,
                status: { in: ["SCHEDULED", "HELD"] },
                scheduledFor: { gte: now, lte: until },
              },
            }),
            can(role, "approval.approve")
              ? db.content.count({
                  where: {
                    workspaceId: workspace.id,
                    status: "PENDING_APPROVAL",
                    deletedAt: null,
                    OR: [{ authorId: null }, { authorId: { not: member.userId } }],
                  },
                })
              : Promise.resolve(0),
            db.facebookPage.count({
              where: { workspaceId: workspace.id, status: "NEEDS_RECONNECT" },
            }),
          ]);

        const template = dailyDigestTemplate({
          userName: member.user.name,
          workspaceName: workspace.name,
          localDate,
          publishedCount,
          failedCount,
          upcomingSchedules,
          pendingApprovals,
          needsReconnectPages,
          url: `${appUrl}/dashboard`,
        });

        await enqueueEmailFn({
          to: member.user.email,
          ...template,
          idempotencyKey: `daily-digest/${workspace.id}/${member.userId}/${localDate}`,
        });
        result.usersEnqueued += 1;
      } catch (error) {
        result.failed += 1;
        await redis.del(claimKey).catch(() => undefined);
        log("error", "daily_digest_enqueue_failed", {
          workspaceId: workspace.id,
          userId: member.userId,
          error: error instanceof Error ? error.name : "unknown",
        });
      }
    }
  }

  log("info", "daily_digest_complete", { ...result });
  return result;
}
