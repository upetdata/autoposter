import {
  META_CREATE_CONTENT_TASK,
  decryptToken,
  type FacebookPageStatus,
  type MetaAccountStatus,
} from "@autoposter/core";
import { getPrisma, type Prisma, type PrismaClient } from "@autoposter/db";
import { needsReconnectTemplate } from "@autoposter/email";
import {
  MetaApiError,
  classifyMetaError,
  getMe,
  getPageInfo,
} from "@autoposter/meta";
import { enqueueEmail } from "@autoposter/queue";

type DbClient = PrismaClient | Prisma.TransactionClient;

const ACTIVE_ACCOUNT_STATUSES: MetaAccountStatus[] = ["CONNECTED", "NEEDS_RECONNECT"];
const ACTIVE_PAGE_STATUSES: FacebookPageStatus[] = ["CONNECTED", "NEEDS_RECONNECT"];

export interface CheckMetaConnectionsResult {
  accountsChecked: number;
  accountsNeedsReconnect: number;
  pagesChecked: number;
  pagesNeedsReconnect: number;
  schedulesHeld: number;
  notificationsSent: number;
  failedAccounts: number;
}

interface CheckDeps {
  db?: DbClient;
  now?: Date;
  appUrl?: string;
  workspaceId?: string;
  enqueueEmailFn?: typeof enqueueEmail;
  getMeFn?: typeof getMe;
  getPageInfoFn?: typeof getPageInfo;
}

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

function isAuthError(error: unknown): boolean {
  return error instanceof MetaApiError && classifyMetaError(error) === "AUTH";
}

function resolveAppUrl(explicit?: string): string {
  const raw = explicit ?? process.env.APP_URL ?? "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

function absoluteUrl(appUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${appUrl}${path.startsWith("/") ? path : `/${path}`}`;
}


async function writeAudit(
  db: DbClient,
  input: {
    workspaceId: string;
    action: string;
    entityType: string;
    entityId: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await db.auditLog.create({
    data: {
      workspaceId: input.workspaceId,
      actorUserId: null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
      ipHash: null,
    },
  });
}

async function notifyNeedsReconnect(
  db: DbClient,
  input: {
    workspaceId: string;
    entityId: string;
    accountName?: string | null;
    pageName?: string | null;
    now: Date;
    appUrl: string;
    enqueueEmailFn: typeof enqueueEmail;
  },
): Promise<number> {
  const workspace = await db.workspace.findUnique({
    where: { id: input.workspaceId },
    select: {
      name: true,
      deletedAt: true,
      members: {
        where: { role: { in: ["OWNER", "ADMIN"] } },
        select: {
          userId: true,
          user: {
            select: {
              name: true,
              email: true,
              notificationPreference: { select: { emailOnReconnect: true } },
            },
          },
        },
      },
    },
  });
  if (!workspace || workspace.deletedAt) return 0;

  const target = input.pageName
    ? `Halaman ${input.pageName}`
    : input.accountName
      ? `akun Meta ${input.accountName}`
      : "Koneksi Facebook";
  const title = "Perlu hubungkan ulang";
  const body = `${target} perlu dihubungkan ulang agar jadwal dapat dilanjutkan.`;
  const link = "/pages";
  const metadata = {
    pageName: input.pageName ?? null,
    accountName: input.accountName ?? null,
    source: "check-meta-connections",
  } as Prisma.InputJsonValue;

  let sent = 0;
  for (const member of workspace.members) {
    await db.notification.create({
      data: {
        workspaceId: input.workspaceId,
        userId: member.userId,
        type: "NEEDS_RECONNECT",
        title,
        body,
        link,
        metadata,
      },
    });
    sent += 1;

    const emailAllowed = member.user.notificationPreference?.emailOnReconnect ?? true;
    if (!emailAllowed || !member.user.email) continue;
    const template = needsReconnectTemplate({
      workspaceName: workspace.name,
      pageName: input.pageName ?? null,
      accountName: input.accountName ?? null,
      url: absoluteUrl(input.appUrl, link),
    });
    try {
      await input.enqueueEmailFn({
        to: member.user.email,
        ...template,
        idempotencyKey: `needs-reconnect/${input.entityId}/${input.now.toISOString().slice(0, 10)}`,
      });
    } catch (error) {
      log("error", "check_meta_connections_email_enqueue_failed", {
        workspaceId: input.workspaceId,
        entityId: input.entityId,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
  return sent;
}

async function markAccountNeedsReconnect(
  db: DbClient,
  input: {
    accountId: string;
    workspaceId: string;
    accountName: string;
    previousStatus: MetaAccountStatus;
    now: Date;
    appUrl: string;
    enqueueEmailFn: typeof enqueueEmail;
    reason: string;
  },
): Promise<{ transitioned: boolean; notificationsSent: number }> {
  const transitioned = input.previousStatus !== "NEEDS_RECONNECT";
  if (transitioned) {
    await db.metaAccount.updateMany({
      where: { id: input.accountId, status: { not: "REVOKED" } },
      data: { status: "NEEDS_RECONNECT", lastCheckedAt: input.now },
    });
    await writeAudit(db, {
      workspaceId: input.workspaceId,
      action: "meta.account_needs_reconnect",
      entityType: "meta_account",
      entityId: input.accountId,
      metadata: {
        source: "check-meta-connections",
        reason: input.reason,
        previousStatus: input.previousStatus,
      },
    });
  } else {
    await db.metaAccount.updateMany({
      where: { id: input.accountId, status: { not: "REVOKED" } },
      data: { lastCheckedAt: input.now },
    });
  }
  let notificationsSent = 0;
  if (transitioned) {
    notificationsSent = await notifyNeedsReconnect(db, {
      workspaceId: input.workspaceId,
      entityId: input.accountId,
      accountName: input.accountName,
      now: input.now,
      appUrl: input.appUrl,
      enqueueEmailFn: input.enqueueEmailFn,
    });
  }
  return { transitioned, notificationsSent };
}

async function markPageNeedsReconnect(
  db: DbClient,
  input: {
    pageId: string;
    workspaceId: string;
    pageName: string;
    accountName: string;
    previousStatus: FacebookPageStatus;
    now: Date;
    appUrl: string;
    enqueueEmailFn: typeof enqueueEmail;
    reason: string;
  },
): Promise<{ transitioned: boolean; schedulesHeld: number; notificationsSent: number; updated: number }> {
  const result = await db.$transaction(async (tx) => {
    const transitioned = input.previousStatus !== "NEEDS_RECONNECT";
    let updated = 0;
    if (transitioned) {
      const res = await tx.facebookPage.updateMany({
        where: { id: input.pageId, status: { not: "DISABLED" } },
        data: { status: "NEEDS_RECONNECT", lastSyncedAt: input.now },
      });
      updated = res.count;
    } else {
      await tx.facebookPage.updateMany({
        where: { id: input.pageId, status: { not: "DISABLED" } },
        data: { lastSyncedAt: input.now },
      });
    }
    const held = await tx.pageSchedule.updateMany({
      where: { workspaceId: input.workspaceId, pageId: input.pageId, status: "SCHEDULED" },
      data: { status: "HELD", nextAttemptAt: null },
    });
    if (transitioned || held.count > 0) {
      await writeAudit(tx, {
        workspaceId: input.workspaceId,
        action: "meta.page_needs_reconnect",
        entityType: "facebook_page",
        entityId: input.pageId,
        metadata: {
          source: "check-meta-connections",
          reason: input.reason,
          previousStatus: input.previousStatus,
          schedulesHeld: held.count,
        },
      });
    }
    return { transitioned, schedulesHeld: held.count, updated };
  });

  let notificationsSent = 0;
  if (result.transitioned) {
    notificationsSent = await notifyNeedsReconnect(db, {
      workspaceId: input.workspaceId,
      entityId: input.pageId,
      accountName: input.accountName,
      pageName: input.pageName,
      now: input.now,
      appUrl: input.appUrl,
      enqueueEmailFn: input.enqueueEmailFn,
    });
  }
  return { ...result, notificationsSent };
}

export async function runCheckMetaConnections(
  deps: CheckDeps = {},
): Promise<CheckMetaConnectionsResult> {
  const db = deps.db ?? getPrisma();
  const now = deps.now ?? new Date();
  const appUrl = resolveAppUrl(deps.appUrl);
  const enqueueEmailFn = deps.enqueueEmailFn ?? enqueueEmail;
  const getMeFn = deps.getMeFn ?? getMe;
  const getPageInfoFn = deps.getPageInfoFn ?? getPageInfo;

  const accounts = await db.metaAccount.findMany({
    where: {
      status: { in: ACTIVE_ACCOUNT_STATUSES },
      ...(deps.workspaceId ? { workspaceId: deps.workspaceId } : {}),
    },
    select: {
      id: true,
      workspaceId: true,
      fbUserName: true,
      status: true,
      userTokenCiphertext: true,
      userTokenIv: true,
      userTokenTag: true,
      tokenKeyVersion: true,
      pages: {
        where: { status: { in: ACTIVE_PAGE_STATUSES } },
        select: {
          id: true,
          workspaceId: true,
          fbPageId: true,
          name: true,
          status: true,
          pageTokenCiphertext: true,
          pageTokenIv: true,
          pageTokenTag: true,
          tokenKeyVersion: true,
        },
      },
    },
  });

  const summary: CheckMetaConnectionsResult = {
    accountsChecked: accounts.length,
    accountsNeedsReconnect: 0,
    pagesChecked: 0,
    pagesNeedsReconnect: 0,
    schedulesHeld: 0,
    notificationsSent: 0,
    failedAccounts: 0,
  };

  for (const account of accounts) {
    try {
      let userToken: string;
      try {
        userToken = decryptToken({
          ciphertext: account.userTokenCiphertext,
          iv: account.userTokenIv,
          authTag: account.userTokenTag,
          keyVersion: account.tokenKeyVersion,
        });
      } catch (error) {
        const marked = await markAccountNeedsReconnect(db, {
          accountId: account.id,
          workspaceId: account.workspaceId,
          accountName: account.fbUserName,
          previousStatus: account.status,
          now,
          appUrl,
          enqueueEmailFn,
          reason: "user_token_decrypt_failed",
        });
        summary.accountsNeedsReconnect += 1;
        summary.notificationsSent += marked.notificationsSent;
        for (const page of account.pages) {
          summary.pagesChecked += 1;
          const pageMarked = await markPageNeedsReconnect(db, {
            pageId: page.id,
            workspaceId: page.workspaceId,
            pageName: page.name,
            accountName: account.fbUserName,
            previousStatus: page.status,
            now,
            appUrl,
            enqueueEmailFn,
            reason: "account_token_invalid",
          });
          if (pageMarked.transitioned || pageMarked.updated > 0) summary.pagesNeedsReconnect += 1;
          summary.schedulesHeld += pageMarked.schedulesHeld;
          summary.notificationsSent += pageMarked.notificationsSent;
        }
        log("warn", "check_meta_connections_account_token_invalid", {
          accountId: account.id,
          error: error instanceof Error ? error.name : "unknown",
        });
        continue;
      }

      try {
        await getMeFn(userToken);
        await db.metaAccount.update({
          where: { id: account.id },
          data: { lastCheckedAt: now },
        });
      } catch (error) {
        if (isAuthError(error)) {
          const marked = await markAccountNeedsReconnect(db, {
            accountId: account.id,
            workspaceId: account.workspaceId,
            accountName: account.fbUserName,
            previousStatus: account.status,
            now,
            appUrl,
            enqueueEmailFn,
            reason: "user_token_auth_error",
          });
          summary.accountsNeedsReconnect += 1;
          summary.notificationsSent += marked.notificationsSent;
          for (const page of account.pages) {
            summary.pagesChecked += 1;
            const pageMarked = await markPageNeedsReconnect(db, {
              pageId: page.id,
              workspaceId: page.workspaceId,
              pageName: page.name,
              accountName: account.fbUserName,
              previousStatus: page.status,
              now,
              appUrl,
              enqueueEmailFn,
              reason: "account_token_invalid",
            });
            if (pageMarked.transitioned || pageMarked.updated > 0) summary.pagesNeedsReconnect += 1;
            summary.schedulesHeld += pageMarked.schedulesHeld;
            summary.notificationsSent += pageMarked.notificationsSent;
          }
          continue;
        }
        if (error instanceof MetaApiError) {
          log("warn", "check_meta_connections_account_transient_error", {
            accountId: account.id,
            error: error.name,
          });
          // transient: jangan ubah status; lanjut cek halaman.
        } else {
          throw error;
        }
      }

      for (const page of account.pages) {
        summary.pagesChecked += 1;
        try {
          let pageToken: string;
          try {
            pageToken = decryptToken({
              ciphertext: page.pageTokenCiphertext,
              iv: page.pageTokenIv,
              authTag: page.pageTokenTag,
              keyVersion: page.tokenKeyVersion,
            });
          } catch {
            const marked = await markPageNeedsReconnect(db, {
              pageId: page.id,
              workspaceId: page.workspaceId,
              pageName: page.name,
              accountName: account.fbUserName,
              previousStatus: page.status,
              now,
              appUrl,
              enqueueEmailFn,
              reason: "page_token_decrypt_failed",
            });
            if (marked.transitioned || marked.updated > 0) summary.pagesNeedsReconnect += 1;
            summary.schedulesHeld += marked.schedulesHeld;
            summary.notificationsSent += marked.notificationsSent;
            continue;
          }

          const info = await getPageInfoFn({ pageId: page.fbPageId, accessToken: pageToken });
          const tasks = info.tasks ?? [];
          const valid =
            info.canCreateContent &&
            tasks.includes(META_CREATE_CONTENT_TASK) &&
            info.fbPageId === page.fbPageId;
          if (!valid) {
            const marked = await markPageNeedsReconnect(db, {
              pageId: page.id,
              workspaceId: page.workspaceId,
              pageName: page.name,
              accountName: account.fbUserName,
              previousStatus: page.status,
              now,
              appUrl,
              enqueueEmailFn,
              reason: "create_content_missing_or_inaccessible",
            });
            if (marked.transitioned || marked.updated > 0) summary.pagesNeedsReconnect += 1;
            summary.schedulesHeld += marked.schedulesHeld;
            summary.notificationsSent += marked.notificationsSent;
            continue;
          }

          await db.facebookPage.update({
            where: { id: page.id },
            data: { lastSyncedAt: now },
          });
        } catch (error) {
          if (isAuthError(error)) {
            const marked = await markPageNeedsReconnect(db, {
              pageId: page.id,
              workspaceId: page.workspaceId,
              pageName: page.name,
              accountName: account.fbUserName,
              previousStatus: page.status,
              now,
              appUrl,
              enqueueEmailFn,
              reason: "page_token_auth_error",
            });
            if (marked.transitioned || marked.updated > 0) summary.pagesNeedsReconnect += 1;
            summary.schedulesHeld += marked.schedulesHeld;
            summary.notificationsSent += marked.notificationsSent;
            continue;
          }
          if (error instanceof MetaApiError) {
            log("warn", "check_meta_connections_page_transient_error", {
              pageId: page.id,
              accountId: account.id,
              error: error.name,
            });
          } else {
            throw error;
          }
        }
      }
    } catch (error) {
      summary.failedAccounts += 1;
      log("error", "check_meta_connections_account_failed", {
        accountId: account.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  log("info", "check_meta_connections_done", summary as unknown as Record<string, unknown>);
  return summary;
}
