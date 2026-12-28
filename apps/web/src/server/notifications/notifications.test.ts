import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  approvalDecidedTemplate,
  approvalRequestedTemplate,
  needsReconnectTemplate,
  profileReminderTemplate,
  publishFailedTemplate,
  workspaceInviteTemplate,
} from "@autoposter/email";
import {
  resolveInviteRecipient,
  resolveNotificationRecipients,
  type NotificationPreferenceFlags,
  type WorkspaceMemberWithUser,
} from "./recipients";
import { buildEmailIdempotencyKey } from "./service";

function makeUser(id: string, name = "Budi", email = "budi@example.test", pref: Partial<NotificationPreferenceFlags> | undefined = undefined) {
  return {
    id,
    name,
    email,
    notificationPreference: pref,
  };
}

function makeMember(userId: string, role: "OWNER" | "ADMIN" | "EDITOR" | "APPROVER", user = makeUser(userId)): WorkspaceMemberWithUser {
  return {
    userId,
    role,
    user,
  };
}

describe("penentuan penerima notifikasi & preferensi (T-22)", () => {
  it("PUBLISH_FAILED: pembuat konten + Owner/Admin menerima, preferensi email dihormati", () => {
    const author = makeUser(randomUUID(), "Author", "author@example.test", {
      emailOnPublishFailed: false,
    });
    const owner = makeUser(randomUUID(), "Owner", "owner@example.test", {
      emailOnPublishFailed: true,
    });
    const editor = makeUser(randomUUID(), "Editor", "editor@example.test"); // default true

    const members = [
      makeMember(owner.id, "OWNER", owner),
      makeMember(editor.id, "EDITOR", editor),
      makeMember(author.id, "EDITOR", author),
    ];

    const recipients = resolveNotificationRecipients({
      type: "PUBLISH_FAILED",
      members,
      author,
    });

    const authorRec = recipients.find((r) => r.userId === author.id);
    const ownerRec = recipients.find((r) => r.userId === owner.id);
    const editorRec = recipients.find((r) => r.userId === editor.id);

    expect(authorRec).toBeDefined();
    expect(authorRec?.inApp).toBe(true);
    expect(authorRec?.sendEmail).toBe(false); // dinonaktifkan di preference

    expect(ownerRec).toBeDefined();
    expect(ownerRec?.inApp).toBe(true);
    expect(ownerRec?.sendEmail).toBe(true); // default true

    expect(editorRec).toBeUndefined(); // Editor biasa bukan Owner/Admin dan bukan author
  });

  it("PUBLISH_SUCCESS: hanya pembuat konten, in-app saja", () => {
    const author = makeUser(randomUUID(), "Author", "author@example.test", {
      emailOnPublishFailed: true,
    });
    const recipients = resolveNotificationRecipients({
      type: "PUBLISH_SUCCESS",
      author,
    });

    expect(recipients).toHaveLength(1);
    expect(recipients[0]?.userId).toBe(author.id);
    expect(recipients[0]?.inApp).toBe(true);
    expect(recipients[0]?.sendEmail).toBe(false);
  });

  it("APPROVAL_REQUESTED: reviewer eligible selain pengaju menerima, pengaju dikecualikan", () => {
    const submitter = makeUser(randomUUID(), "Pengaju", "sub@example.test");
    const owner = makeUser(randomUUID(), "Owner", "owner@example.test");
    const approver = makeUser(randomUUID(), "Approver", "app@example.test", { emailOnApproval: false });
    const editor = makeUser(randomUUID(), "Editor", "ed@example.test"); // Editor tidak eligible review

    const members = [
      makeMember(submitter.id, "EDITOR", submitter),
      makeMember(owner.id, "OWNER", owner),
      makeMember(approver.id, "APPROVER", approver),
      makeMember(editor.id, "EDITOR", editor),
    ];

    const recipients = resolveNotificationRecipients({
      type: "APPROVAL_REQUESTED",
      members,
      submitterId: submitter.id,
    });

    const userIds = recipients.map((r) => r.userId);
    expect(userIds).toContain(owner.id);
    expect(userIds).toContain(approver.id);
    expect(userIds).not.toContain(submitter.id); // Pengaju dikecualikan
    expect(userIds).not.toContain(editor.id); // Editor tidak eligible

    const approverRec = recipients.find((r) => r.userId === approver.id);
    expect(approverRec?.sendEmail).toBe(false);
  });

  it("NEEDS_RECONNECT: hanya Owner/Admin dan menghormati emailOnReconnect", () => {
    const owner = makeUser(randomUUID(), "Owner", "owner@example.test", {
      emailOnReconnect: false,
    });
    const admin = makeUser(randomUUID(), "Admin", "admin@example.test");
    const editor = makeUser(randomUUID(), "Editor", "editor@example.test");
    const members = [
      makeMember(owner.id, "OWNER", owner),
      makeMember(admin.id, "ADMIN", admin),
      makeMember(editor.id, "EDITOR", editor),
    ];

    const recipients = resolveNotificationRecipients({ type: "NEEDS_RECONNECT", members });

    expect(recipients.map((r) => r.userId).sort()).toEqual([owner.id, admin.id].sort());
    expect(recipients.find((r) => r.userId === owner.id)?.sendEmail).toBe(false);
    expect(recipients.find((r) => r.userId === admin.id)?.sendEmail).toBe(true);
    expect(recipients.find((r) => r.userId === editor.id)).toBeUndefined();
  });

  it("APPROVAL_DECIDED: hanya pengaju dan menghormati emailOnApproval", () => {
    const submitter = makeUser(randomUUID(), "Pengaju", "sub@example.test", {
      emailOnApproval: false,
    });
    const recipients = resolveNotificationRecipients({ type: "APPROVAL_DECIDED", submitter });
    expect(recipients).toHaveLength(1);
    expect(recipients[0]?.userId).toBe(submitter.id);
    expect(recipients[0]?.inApp).toBe(true);
    expect(recipients[0]?.sendEmail).toBe(false);

    expect(resolveNotificationRecipients({ type: "APPROVAL_DECIDED", submitter: null })).toEqual([]);
  });

  it("PROFILE_REMINDER: mengikuti channel IN_APP / EMAIL / BOTH dan preferensi", () => {
    const author = makeUser(randomUUID(), "Author", "author@example.test");

    const inApp = resolveNotificationRecipients({
      type: "PROFILE_REMINDER",
      author,
      channel: "IN_APP",
    });
    expect(inApp).toHaveLength(1);
    expect(inApp[0]).toMatchObject({ inApp: true, sendEmail: false });

    const email = resolveNotificationRecipients({
      type: "PROFILE_REMINDER",
      author,
      channel: "EMAIL",
    });
    expect(email).toHaveLength(1);
    expect(email[0]).toMatchObject({ inApp: false, sendEmail: true });

    const both = resolveNotificationRecipients({
      type: "PROFILE_REMINDER",
      author,
      channel: "BOTH",
    });
    expect(both[0]).toMatchObject({ inApp: true, sendEmail: true });

    const disabled = resolveNotificationRecipients({
      type: "PROFILE_REMINDER",
      author: { ...author, notificationPreference: { emailOnProfileReminder: false } },
      channel: "EMAIL",
    });
    expect(disabled).toEqual([]);
  });

  it("WORKSPACE_INVITE: alamat undangan diterima langsung, preferensi emailOnInvite dihormati", () => {
    expect(resolveInviteRecipient({ email: " tamu@example.test " })).toEqual({
      email: "tamu@example.test",
      emailEnabled: true,
    });
    expect(
      resolveInviteRecipient({
        email: "tamu@example.test",
        preference: { emailOnInvite: false },
      }),
    ).toEqual({ email: "tamu@example.test", emailEnabled: false });
  });

  it("buildEmailIdempotencyKey membuat format <event-type>/<entity-id>[/<suffix>] dengan benar", () => {
    expect(buildEmailIdempotencyKey("PUBLISH_FAILED", "content-123")).toBe(
      "publish-failed/content-123",
    );
    expect(buildEmailIdempotencyKey("WORKSPACE_INVITE", "invite-abc", "user-1")).toBe(
      "workspace-invite/invite-abc/user-1",
    );
  });
});

describe("template email non-auth (T-22)", () => {
  const xss = '<script>alert("x")</script>';

  it("semua template punya HTML + teks biasa dan meng-escape input", () => {
    const templates = [
      workspaceInviteTemplate({
        workspaceName: `Toko ${xss}`,
        inviterName: xss,
        role: "EDITOR",
        url: "https://app.example.test/invite?token=abc",
      }),
      approvalRequestedTemplate({
        contentTitle: `Promo ${xss}`,
        submitterName: xss,
        workspaceName: "Toko",
        url: "https://app.example.test/approvals",
      }),
      approvalDecidedTemplate({
        contentTitle: `Promo ${xss}`,
        decision: "REJECTED",
        reviewerName: xss,
        note: `Catatan ${xss}`,
        workspaceName: "Toko",
        url: "https://app.example.test/content/1",
      }),
      publishFailedTemplate({
        contentTitle: `Promo ${xss}`,
        pageName: `Halaman ${xss}`,
        errorMessage: `Error ${xss}`,
        workspaceName: "Toko",
        url: "https://app.example.test/content/1",
      }),
      needsReconnectTemplate({
        workspaceName: "Toko",
        pageName: `Halaman ${xss}`,
        url: "https://app.example.test/pages",
      }),
      profileReminderTemplate({
        contentTitle: `Promo ${xss}`,
        caption: `Caption ${xss}`,
        phase: "SECOND",
        url: "https://app.example.test/content/1",
      }),
    ];

    for (const template of templates) {
      expect(template.subject.length).toBeGreaterThan(3);
      expect(template.html).toContain("<!doctype html>");
      expect(template.html).not.toContain("<script>");
      expect(template.html).toContain("&lt;script&gt;");
      expect(template.text.length).toBeGreaterThan(20);
    }

    expect(templates[0]?.text).toContain("https://app.example.test/invite?token=abc");
    expect(templates[1]?.subject).toContain("Persetujuan");
    expect(templates[2]?.text).toContain("ditolak");
    expect(templates[3]?.text).toContain("gagal dipublikasikan");
    expect(templates[4]?.text).toContain("Hubungkan ulang");
    expect(templates[5]?.text).toContain("Caption");
  });
});
