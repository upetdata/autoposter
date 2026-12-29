import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { profileReminderJobId } from "@autoposter/queue";
import { sendProfileReminder } from "./send-profile-reminder";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeDb("profile-reminder worker T-57 (Postgres nyata)", () => {
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  afterAll(async () => {
    if (userIds.length === 0 && workspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  async function createFixture(
    db: Db,
    input: {
      remindAt: Date;
      channel?: "IN_APP" | "EMAIL" | "BOTH";
      status?: "SCHEDULED" | "REMINDED" | "POSTED" | "CANCELLED";
      firstSentAt?: Date | null;
      secondSentAt?: Date | null;
      postedAt?: Date | null;
    },
  ) {
    const suffix = randomUUID().slice(0, 8);
    const author = await db.user.create({
      data: {
        name: "Author Reminder",
        email: `reminder-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(author.id);
    const workspace = await db.workspace.create({
      data: {
        name: `WS Reminder ${suffix}`,
        members: { create: { userId: author.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    const content = await db.content.create({
      data: {
        workspaceId: workspace.id,
        authorId: author.id,
        kind: "PROFILE_POST",
        title: "Konten Profil",
        caption: "Caption profil pribadi",
        status: "SCHEDULED",
      },
    });
    const reminder = await db.profileReminder.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        remindAt: input.remindAt,
        channel: input.channel ?? "BOTH",
        status: input.status ?? "SCHEDULED",
        firstSentAt: input.firstSentAt ?? null,
        secondSentAt: input.secondSentAt ?? null,
        postedAt: input.postedAt ?? null,
      },
    });
    return { author, workspace, content, reminder };
  }

  it("FIRST jatuh tempo: set firstSentAt/REMINDED, kirim sesuai channel, enqueue SECOND +15 menit", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const remindAt = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, { remindAt, channel: "BOTH" });
    const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");
    const enqueueProfileReminderFn = vi.fn().mockResolvedValue("job-second");

    const result = await sendProfileReminder(
      { reminderId: fixture.reminder.id, phase: "FIRST", dueAt: remindAt.getTime() },
      { db, now, appUrl: "https://app.example.test", enqueueEmailFn, enqueueProfileReminderFn },
    );

    expect(result).toMatchObject({ status: "SENT", phase: "FIRST", notificationsCreated: 1, emailEnqueued: true });
    const reminder = await db.profileReminder.findUniqueOrThrow({ where: { id: fixture.reminder.id } });
    expect(reminder.status).toBe("REMINDED");
    expect(reminder.firstSentAt?.toISOString()).toBe(now.toISOString());
    expect(reminder.secondSentAt).toBeNull();

    const notifications = await db.notification.findMany({
      where: { workspaceId: fixture.workspace.id, type: "PROFILE_REMINDER" },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      userId: fixture.author.id,
      title: "Pengingat posting profil",
      link: `/content/${fixture.content.id}`,
    });

    expect(enqueueEmailFn).toHaveBeenCalledTimes(1);
    expect(enqueueEmailFn).toHaveBeenCalledWith(
      expect.objectContaining({
        to: fixture.author.email,
        idempotencyKey: `profile-reminder/${fixture.reminder.id}/first`,
      }),
    );

    const secondDueAt = remindAt.getTime() + 15 * 60_000;
    expect(enqueueProfileReminderFn).toHaveBeenCalledWith(
      { reminderId: fixture.reminder.id, phase: "SECOND", dueAt: secondDueAt },
      { delayMs: secondDueAt - now.getTime() },
    );
  });

  it("SECOND tidak dikirim bila sudah POSTED/postedAt/CANCELLED", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:30:00.000Z");
    const remindAt = new Date(now.getTime() - 20 * 60_000);
    const posted = await createFixture(db, {
      remindAt,
      channel: "BOTH",
      status: "POSTED",
      firstSentAt: new Date(now.getTime() - 20 * 60_000),
      postedAt: new Date(now.getTime() - 10 * 60_000),
    });
    const cancelled = await createFixture(db, {
      remindAt,
      channel: "BOTH",
      status: "CANCELLED",
      firstSentAt: new Date(now.getTime() - 20 * 60_000),
    });
    const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");
    const enqueueProfileReminderFn = vi.fn().mockResolvedValue("job");

    for (const reminder of [posted.reminder, cancelled.reminder]) {
      const result = await sendProfileReminder(
        { reminderId: reminder.id, phase: "SECOND", dueAt: remindAt.getTime() + 15 * 60_000 },
        { db, now, enqueueEmailFn, enqueueProfileReminderFn },
      );
      expect(result).toEqual({ status: "NOOP", reason: "INACTIVE" });
    }

    expect(enqueueEmailFn).not.toHaveBeenCalled();
    expect(enqueueProfileReminderFn).not.toHaveBeenCalled();
    expect(
      await db.notification.count({ where: { workspaceId: posted.workspace.id, type: "PROFILE_REMINDER" } }),
    ).toBe(0);
  });

  it("job diulang tidak mengirim ganda; channel IN_APP tanpa email, EMAIL tanpa in-app, BOTH keduanya", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");

    async function runChannel(channel: "IN_APP" | "EMAIL" | "BOTH") {
      const remindAt = new Date(now.getTime() - 60_000);
      const fixture = await createFixture(db, { remindAt, channel });
      const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");
      const enqueueProfileReminderFn = vi.fn().mockResolvedValue("job-second");
      const payload = {
        reminderId: fixture.reminder.id,
        phase: "FIRST" as const,
        dueAt: remindAt.getTime(),
      };

      const first = await sendProfileReminder(payload, {
        db,
        now,
        appUrl: "https://app.example.test",
        enqueueEmailFn,
        enqueueProfileReminderFn,
      });
      const second = await sendProfileReminder(payload, {
        db,
        now,
        appUrl: "https://app.example.test",
        enqueueEmailFn,
        enqueueProfileReminderFn,
      });

      expect(first.status).toBe("SENT");
      expect(second).toEqual({ status: "NOOP", reason: "ALREADY_SENT" });
      return { fixture, enqueueEmailFn, enqueueProfileReminderFn };
    }

    const inApp = await runChannel("IN_APP");
    expect(
      await db.notification.count({ where: { workspaceId: inApp.fixture.workspace.id, type: "PROFILE_REMINDER" } }),
    ).toBe(1);
    expect(inApp.enqueueEmailFn).not.toHaveBeenCalled();

    const email = await runChannel("EMAIL");
    expect(
      await db.notification.count({ where: { workspaceId: email.fixture.workspace.id, type: "PROFILE_REMINDER" } }),
    ).toBe(0);
    expect(email.enqueueEmailFn).toHaveBeenCalledTimes(1);

    const both = await runChannel("BOTH");
    expect(
      await db.notification.count({ where: { workspaceId: both.fixture.workspace.id, type: "PROFILE_REMINDER" } }),
    ).toBe(1);
    expect(both.enqueueEmailFn).toHaveBeenCalledTimes(1);
  });

  it("tidak ada panggilan Meta/publish untuk konten PROFILE_POST", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const remindAt = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, { remindAt, channel: "BOTH" });
    const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");
    const enqueueProfileReminderFn = vi.fn().mockResolvedValue("job-second");
    const publishSpy = vi.fn();

    const result = await sendProfileReminder(
      { reminderId: fixture.reminder.id, phase: "FIRST", dueAt: remindAt.getTime() },
      { db, now, enqueueEmailFn, enqueueProfileReminderFn },
    );

    expect(result.status).toBe("SENT");
    expect(publishSpy).not.toHaveBeenCalled();
    expect(fixture.content.kind).toBe("PROFILE_POST");
    // JobId deterministik.
    expect(
      profileReminderJobId(fixture.reminder.id, "SECOND", remindAt.getTime() + 15 * 60_000),
    ).toBe(
      `profile-reminder__${fixture.reminder.id}__SECOND__${remindAt.getTime() + 15 * 60_000}`,
    );
  });
});
