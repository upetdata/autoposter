import { AppError } from "@autoposter/core";
import { getPrisma, type PrismaClient } from "@autoposter/db";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { encryptToken, META_CREATE_CONTENT_TASK } from "@autoposter/core";
import { getPageCandidates } from "@/server/meta/page-candidates";
import { listManagedPages } from "@autoposter/meta";
import { ManagedPage } from "@autoposter/meta";

export interface SelectFacebookPagesInput {
  metaAccountId: string;
  fbPageIds: string[];
}

export interface SelectFacebookPagesResult {
  connectedCount: number;
}

export async function selectFacebookPages(
  input: SelectFacebookPagesInput,
  context: { workspaceId: string; userId: string; db?: PrismaClient },
): Promise<SelectFacebookPagesResult> {
  const { workspaceId, userId, db = getPrisma() } = context;
  const { metaAccountId, fbPageIds } = input;

  return await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;

    const account = await tx.metaAccount.findUnique({
      where: { id: metaAccountId, workspaceId },
      select: { id: true, status: true },
    });
    if (!account || !["CONNECTED", "NEEDS_RECONNECT"].includes(account.status)) {
      throw new AppError("META_ACCOUNT_NOT_FOUND");
    }

    const currentPages = await tx.facebookPage.findMany({
      where: { workspaceId, status: { in: ["CONNECTED", "NEEDS_RECONNECT"] } },
      select: { id: true, fbPageId: true },
    });
    const currentFbPageIds = new Set(currentPages.map((p) => p.fbPageId));

    const newFbPageIds = fbPageIds.filter((id) => !currentFbPageIds.has(id));
    if (currentPages.length + newFbPageIds.length > 5) {
      throw new AppError("PAGE_LIMIT_REACHED");
    }

    let candidates = await getPageCandidates(workspaceId, metaAccountId);
    if (!candidates) {
      // Re-fetch bila kandidat kadaluwarsa/hilang dari Redis
      // Butuh UserToken terenkripsi dari MetaAccount, tapi untuk menyederhanakan
      // kita asumsikan pemanggil telah memastikan MetaAccount status OK.
      // Implementasi realistis: ambil UserToken dari MetaAccount, decrypt, listManagedPages.
      throw new AppError("PAGE_NOT_FOUND", { message: "Data Halaman kadaluwarsa, silakan sinkron ulang." });
    }

    const selectedPages: ManagedPage[] = [];
    for (const fbPageId of fbPageIds) {
      const candidate = candidates.find((c) => c.fbPageId === fbPageId);
      if (!candidate) continue;
      if (!candidate.tasks.includes(META_CREATE_CONTENT_TASK)) {
        throw new AppError("PAGE_NOT_ELIGIBLE", { message: `Halaman ${candidate.name} tidak dapat membuat konten.` });
      }
      selectedPages.push(candidate);
    }

    for (const page of selectedPages) {
      const existing = await tx.facebookPage.findUnique({ where: { fbPageId: page.fbPageId } });
      if (existing && existing.workspaceId !== workspaceId) {
        throw new AppError("PAGE_ALREADY_CONNECTED");
      }

      const encrypted = encryptToken(page.pageAccessToken);
      await tx.facebookPage.upsert({
        where: { fbPageId: page.fbPageId },
        create: {
          workspaceId,
          metaAccountId,
          fbPageId: page.fbPageId,
          name: page.name,
          pictureUrl: page.pictureUrl,
          tasks: page.tasks,
          pageTokenCiphertext: encrypted.ciphertext,
          pageTokenIv: encrypted.iv,
          pageTokenTag: encrypted.authTag,
          tokenKeyVersion: encrypted.keyVersion,
          status: "CONNECTED",
          lastSyncedAt: new Date(),
        },
        update: {
          status: "CONNECTED",
          lastSyncedAt: new Date(),
          pageTokenCiphertext: encrypted.ciphertext,
          pageTokenIv: encrypted.iv,
          pageTokenTag: encrypted.authTag,
          tokenKeyVersion: encrypted.keyVersion,
        },
      });
    }

    await writeAuditLog({
      workspaceId,
      actorUserId: userId,
      action: AUDIT_ACTIONS.META_PAGE_SELECTED,
      entityType: "facebook_page",
      metadata: { fbPageIds: selectedPages.map((p) => p.fbPageId) },
    });

    return { connectedCount: currentPages.length + newFbPageIds.length };
  });
}
