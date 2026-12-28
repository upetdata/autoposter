import { getEnv } from "@autoposter/config";
import { createPrismaClient } from "./client";

// ID deterministik agar seed idempoten.
const ids = {
  user: "00000000-0000-4000-8000-000000000001",
  workspace: "00000000-0000-4000-8000-000000000010",
  metaAccount: "00000000-0000-4000-8000-000000000020",
  page1: "00000000-0000-4000-8000-000000000101",
  page2: "00000000-0000-4000-8000-000000000102",
  contentDraft: "00000000-0000-4000-8000-000000000201",
  contentScheduled: "00000000-0000-4000-8000-000000000202",
  contentPublished: "00000000-0000-4000-8000-000000000203",
  contentProfile: "00000000-0000-4000-8000-000000000204",
  schedulePublished: "00000000-0000-4000-8000-000000000301",
  scheduleScheduled: "00000000-0000-4000-8000-000000000302",
  scheduleFailed: "00000000-0000-4000-8000-000000000303",
  reminder: "00000000-0000-4000-8000-000000000401",
};

async function main() {
  const env = getEnv("common");
  if (env.NODE_ENV === "production") {
    throw new Error("Seed dilarang dijalankan saat NODE_ENV=production.");
  }

  const prisma = createPrismaClient({ max: 2 });
  try {
    const now = new Date();
    const inTwoHours = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    // Ciphertext dummy — BUKAN token asli, hanya placeholder terenkripsi palsu.
    const dummyCipher = {
      ciphertext: "c2VlZC1kdW1teS1jaXBoZXJ0ZXh0",
      iv: "c2VlZC1kdW1teS1pdg==",
      tag: "c2VlZC1kdW1teS10YWc=",
      keyVersion: 1,
    };

    await prisma.user.upsert({
      where: { id: ids.user },
      update: { name: "Demo Owner", timezone: "Asia/Jakarta" },
      create: {
        id: ids.user,
        name: "Demo Owner",
        email: "demo@autoposter.local",
        emailVerified: true,
        timezone: "Asia/Jakarta",
        notificationPreference: { create: {} },
      },
    });

    await prisma.workspace.upsert({
      where: { id: ids.workspace },
      update: { name: "Demo UMKM" },
      create: {
        id: ids.workspace,
        name: "Demo UMKM",
        timezone: "Asia/Jakarta",
        approvalRequired: false,
      },
    });

    await prisma.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: ids.workspace, userId: ids.user } },
      update: { role: "OWNER" },
      create: { workspaceId: ids.workspace, userId: ids.user, role: "OWNER" },
    });

    await prisma.metaAccount.upsert({
      where: { workspaceId_fbUserId: { workspaceId: ids.workspace, fbUserId: "seed-fb-user-1" } },
      update: {},
      create: {
        id: ids.metaAccount,
        workspaceId: ids.workspace,
        fbUserId: "seed-fb-user-1",
        fbUserName: "Demo FB User",
        userTokenCiphertext: dummyCipher.ciphertext,
        userTokenIv: dummyCipher.iv,
        userTokenTag: dummyCipher.tag,
        tokenKeyVersion: dummyCipher.keyVersion,
        status: "CONNECTED",
        connectedById: ids.user,
      },
    });

    const pages = [
      { id: ids.page1, fbPageId: "seed-page-1", name: "Demo UMKM Page" },
      { id: ids.page2, fbPageId: "seed-page-2", name: "Demo Kedua Page" },
    ];
    for (const page of pages) {
      await prisma.facebookPage.upsert({
        where: { id: page.id },
        update: {},
        create: {
          id: page.id,
          workspaceId: ids.workspace,
          metaAccountId: ids.metaAccount,
          fbPageId: page.fbPageId,
          name: page.name,
          tasks: ["CREATE_CONTENT", "MANAGE"],
          pageTokenCiphertext: dummyCipher.ciphertext,
          pageTokenIv: dummyCipher.iv,
          pageTokenTag: dummyCipher.tag,
          tokenKeyVersion: dummyCipher.keyVersion,
          status: "CONNECTED",
        },
      });
    }

    const contents = [
      {
        id: ids.contentDraft,
        workspaceId: ids.workspace,
        authorId: ids.user,
        kind: "PAGE_POST" as const,
        title: "Draft konten demo",
        caption: "Caption draft yang masih bisa diedit.",
        tone: "CASUAL" as const,
        status: "DRAFT" as const,
      },
      {
        id: ids.contentScheduled,
        workspaceId: ids.workspace,
        authorId: ids.user,
        kind: "PAGE_POST" as const,
        title: "Konten terjadwal demo",
        caption: "Konten yang dijadwalkan ke Halaman demo.",
        tone: "PROMO" as const,
        status: "SCHEDULED" as const,
      },
      {
        id: ids.contentPublished,
        workspaceId: ids.workspace,
        authorId: ids.user,
        kind: "PAGE_POST" as const,
        title: "Konten terbit demo",
        caption: "Konten yang sudah terbit di Halaman demo.",
        tone: "FORMAL" as const,
        status: "PARTIALLY_PUBLISHED" as const,
      },
      {
        id: ids.contentProfile,
        workspaceId: ids.workspace,
        authorId: ids.user,
        kind: "PROFILE_POST" as const,
        title: "Draft profil pribadi demo",
        caption: "Konten untuk profil pribadi (ingatkan manual).",
        tone: "CASUAL" as const,
        status: "APPROVED" as const,
      },
    ];
    for (const content of contents) {
      await prisma.content.upsert({ where: { id: content.id }, update: {}, create: content });
    }

    const schedules = [
      {
        id: ids.schedulePublished,
        contentId: ids.contentPublished,
        pageId: ids.page1,
        scheduledFor: new Date(now.getTime() - 24 * 60 * 60 * 1000),
        status: "PUBLISHED" as const,
        externalPostId: "seed-post-1",
        publishedAt: new Date(now.getTime() - 24 * 60 * 60 * 1000),
        attemptCount: 1,
      },
      {
        id: ids.scheduleScheduled,
        contentId: ids.contentScheduled,
        pageId: ids.page1,
        scheduledFor: inTwoHours,
        status: "SCHEDULED" as const,
        attemptCount: 0,
      },
      {
        id: ids.scheduleFailed,
        contentId: ids.contentPublished,
        pageId: ids.page2,
        scheduledFor: new Date(now.getTime() - 23 * 60 * 60 * 1000),
        status: "FAILED" as const,
        attemptCount: 4,
        autoRetryCount: 3,
        lastErrorCode: "RETRY_EXHAUSTED",
        lastErrorMessage: "Retry otomatis habis (seed).",
        lastErrorUserMessage: "Gagal menerbitkan setelah beberapa percobaan.",
      },
    ];
    for (const schedule of schedules) {
      await prisma.pageSchedule.upsert({
        where: { contentId_pageId: { contentId: schedule.contentId, pageId: schedule.pageId } },
        update: {},
        create: {
          ...schedule,
          workspaceId: ids.workspace,
          createdById: ids.user,
        },
      });
    }

    await prisma.profileReminder.upsert({
      where: { contentId: ids.contentProfile },
      update: {},
      create: {
        id: ids.reminder,
        contentId: ids.contentProfile,
        workspaceId: ids.workspace,
        remindAt: inTwoHours,
        channel: "IN_APP",
        status: "SCHEDULED",
      },
    });

    console.log("Seed selesai (idempoten). Akun demo: demo@autoposter.local");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
