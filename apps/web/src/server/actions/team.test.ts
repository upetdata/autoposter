import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import type { EmailJob } from "@autoposter/queue";
import type { AuthSessionData } from "@/server/auth/guards";

loadRootEnv(process.cwd());

const state = vi.hoisted(() => ({
  session: null as AuthSessionData | null,
  headers: new Headers(),
  jobs: [] as EmailJob[],
}));

vi.mock("@autoposter/queue", () => ({
  enqueueEmail: async (job: EmailJob) => {
    state.jobs.push(job);
    return `job-${state.jobs.length}`;
  },
}));

vi.mock("@/lib/auth", () => ({
  SESSION_ABSOLUTE_DAYS: 30,
  getAuth: () => ({
    api: {
      getSession: async () => state.session,
      signOut: async () => undefined,
    },
  }),
}));

vi.mock("next/headers", () => ({
  headers: async () => state.headers,
}));

const {
  acceptInvitation,
  changeMemberRole,
  inviteMember,
  removeMember,
  resendInvitation,
  revokeInvitation,
} = await import("./team");

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

function makeSession(
  user: { id: string; name: string; email: string },
  options: { emailVerified?: boolean } = {},
): AuthSessionData {
  const now = Date.now();
  return {
    session: {
      id: randomUUID(),
      token: `token-${user.id}`,
      userId: user.id,
      createdAt: new Date(now - 60_000),
      expiresAt: new Date(now + 7 * 24 * 60 * 60 * 1000),
    },
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: options.emailVerified ?? true,
    },
  };
}

function extractInviteToken(job: EmailJob | undefined): string {
  if (!job) throw new Error("Email undangan tidak ter-enqueue.");
  const match = (job.text ?? "").match(/\/invite\/([A-Za-z0-9_-]+)/);
  if (!match?.[1]) throw new Error("Tautan undangan tidak ditemukan di email.");
  return match[1];
}

const DAY_MS = 24 * 60 * 60 * 1000;

describeDb("Server Actions tim T-23 (Postgres nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

  afterAll(async () => {
    if (createdUserIds.length === 0 && createdWorkspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  });

  beforeEach(() => {
    state.session = null;
    state.headers = new Headers();
    state.jobs.length = 0;
  });

  function loginAs(
    user: { id: string; name: string; email: string },
    workspaceId: string,
    options?: { emailVerified?: boolean },
  ) {
    state.session = makeSession(user, options);
    state.headers = new Headers({ cookie: `autoposter.workspace=${workspaceId}` });
  }

  async function createUser(
    db: Db,
    label: string,
    overrides: { email?: string; emailVerified?: boolean } = {},
  ) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: overrides.email ?? `team-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: overrides.emailVerified ?? true,
        notificationPreference: { create: {} },
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function createWorkspace(db: Db, label: string) {
    const owner = await createUser(db, `${label}owner`);
    const workspace = await db.workspace.create({
      data: {
        name: `Workspace ${label}`,
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    createdWorkspaceIds.push(workspace.id);
    const ownerMember = await db.workspaceMember.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: workspace.id, userId: owner.id } },
    });
    return { owner, ownerMember, workspace };
  }

  async function addMember(
    db: Db,
    workspaceId: string,
    role: "OWNER" | "ADMIN" | "EDITOR" | "APPROVER",
    label: string,
    overrides: { email?: string; emailVerified?: boolean } = {},
  ) {
    const user = await createUser(db, label, overrides);
    const member = await db.workspaceMember.create({
      data: { workspaceId, userId: user.id, role },
    });
    return { user, member };
  }

  it("inviteMember: membuat undangan PENDING, token hanya disimpan sebagai hash, email + audit benar", async () => {
    const db = await loadDb();
    const { owner, ownerMember, workspace } = await createWorkspace(db, "Invite");
    loginAs(owner, workspace.id);
    const before = Date.now();

    const result = await inviteMember({
      email: "  New.Member@Example.Test ",
      role: "EDITOR",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.data.email).toBe("new.member@example.test");
    expect(result.data.role).toBe("EDITOR");
    expect(result.data.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 7 * DAY_MS - 1000);
    expect(result.data.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 7 * DAY_MS + 1000);

    const invitation = await db.workspaceInvitation.findUniqueOrThrow({
      where: { id: result.data.invitationId },
    });
    expect(invitation).toMatchObject({
      workspaceId: workspace.id,
      email: "new.member@example.test",
      role: "EDITOR",
      status: "PENDING",
      invitedById: owner.id,
      acceptedAt: null,
    });
    expect(invitation.tokenHash).toMatch(/^[a-f0-9]{64}$/);

    expect(state.jobs).toHaveLength(1);
    const job = state.jobs[0];
    const token = extractInviteToken(job);
    expect(job?.to).toBe("new.member@example.test");
    expect(job?.subject).toContain(workspace.name);
    expect(job?.idempotencyKey).toBe(`workspace-invite/${invitation.id}`);
    expect(job?.text).toContain(`/invite/${token}`);
    expect(job?.html).toContain(`/invite/${token}`);
    expect(invitation.tokenHash).not.toBe(token);

    const audits = await db.auditLog.findMany({ where: { workspaceId: workspace.id } });
    const invitedAudit = audits.find((a) => a.action === "member.invited");
    expect(invitedAudit).toMatchObject({
      actorUserId: owner.id,
      entityType: "workspace_invitation",
      entityId: invitation.id,
    });
    const serializedAudit = JSON.stringify(audits);
    expect(serializedAudit).not.toContain(token);
    expect(serializedAudit).not.toContain(invitation.tokenHash);
    expect(ownerMember.role).toBe("OWNER");
  });

  it("resend merotasi token & memperpanjang expiry; token lama gagal; terima undangan sukses", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Flow");
    const invitee = await createUser(db, "Invitee", {
      email: "Invitee.Mixed@Example.Test",
      emailVerified: true,
    });
    loginAs(owner, workspace.id);

    const invited = await inviteMember({ email: invitee.email, role: "APPROVER" });
    if (!invited.ok) throw new Error(invited.error.message);
    const invitationId = invited.data.invitationId;
    const token1 = extractInviteToken(state.jobs[0]);
    const firstInvitation = await db.workspaceInvitation.findUniqueOrThrow({
      where: { id: invitationId },
    });

    // Perpendek expiry dulu agar rotasi terlihat jelas.
    await db.workspaceInvitation.update({
      where: { id: invitationId },
      data: { expiresAt: new Date(Date.now() + 60_000) },
    });

    const resent = await resendInvitation({ invitationId });
    expect(resent.ok).toBe(true);
    if (!resent.ok) throw new Error(resent.error.message);
    const token2 = extractInviteToken(state.jobs[1]);
    expect(token2).not.toBe(token1);
    expect(state.jobs).toHaveLength(2);
    expect(state.jobs[1]?.idempotencyKey).toMatch(
      new RegExp(`^workspace-invite/${invitationId}/resend-[a-f0-9]{12}$`),
    );
    expect(state.jobs[1]?.idempotencyKey).not.toBe(state.jobs[0]?.idempotencyKey);

    const secondInvitation = await db.workspaceInvitation.findUniqueOrThrow({
      where: { id: invitationId },
    });
    expect(secondInvitation.tokenHash).not.toBe(firstInvitation.tokenHash);
    expect(secondInvitation.expiresAt.getTime()).toBeGreaterThan(
      resent.data.expiresAt.getTime() - 1000,
    );
    expect(secondInvitation.status).toBe("PENDING");

    // Pengguna lain tidak bisa memakai token lama atau baru.
    loginAs(invitee, workspace.id);
    const oldToken = await acceptInvitation({ token: token1 });
    expect(oldToken).toMatchObject({ ok: false, error: { code: "INVITATION_INVALID" } });

    const mismatchInvitee = await createUser(db, "Mismatch");
    loginAs(mismatchInvitee, workspace.id);
    const mismatch = await acceptInvitation({ token: token2 });
    expect(mismatch).toMatchObject({
      ok: false,
      error: { code: "INVITATION_EMAIL_MISMATCH" },
    });

    // Email sesi dibandingkan case-insensitive; user terverifikasi bisa menerima.
    loginAs(invitee, workspace.id);
    const accepted = await acceptInvitation({ token: token2 });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) throw new Error(accepted.error.message);
    expect(accepted.data).toMatchObject({
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      role: "APPROVER",
    });
    const membership = await db.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId: workspace.id, userId: invitee.id },
      },
    });
    expect(membership).toMatchObject({ id: accepted.data.memberId, role: "APPROVER" });
    const acceptedInvitation = await db.workspaceInvitation.findUniqueOrThrow({
      where: { id: invitationId },
    });
    expect(acceptedInvitation.status).toBe("ACCEPTED");
    expect(acceptedInvitation.acceptedAt).not.toBeNull();

    // Token yang sudah dipakai ditolak.
    const reuse = await acceptInvitation({ token: token2 });
    expect(reuse).toMatchObject({ ok: false, error: { code: "INVITATION_INVALID" } });

    const audits = await db.auditLog.findMany({ where: { workspaceId: workspace.id } });
    const actions = audits.map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "member.invited",
        "member.invitation_resent",
        "member.invitation_accepted",
      ]),
    );
    const acceptedAudit = audits.find((a) => a.action === "member.invitation_accepted");
    expect(acceptedAudit).toMatchObject({
      actorUserId: invitee.id,
      entityType: "workspace_member",
      entityId: accepted.data.memberId,
    });
    expect(JSON.stringify(audits)).not.toContain(token1);
    expect(JSON.stringify(audits)).not.toContain(token2);
  });

  it("revokeInvitation: PENDING -> REVOKED; token ditolak; resend/revoke ulang ditolak", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Revoke");
    const invitee = await createUser(db, "Revoked");
    loginAs(owner, workspace.id);

    const invited = await inviteMember({ email: invitee.email, role: "EDITOR" });
    if (!invited.ok) throw new Error(invited.error.message);
    const invitationId = invited.data.invitationId;
    const token = extractInviteToken(state.jobs[0]);

    const revoked = await revokeInvitation({ invitationId });
    expect(revoked).toEqual({
      ok: true,
      data: { invitationId, status: "REVOKED" },
    });
    expect(
      (await db.workspaceInvitation.findUniqueOrThrow({ where: { id: invitationId } })).status,
    ).toBe("REVOKED");

    loginAs(invitee, workspace.id);
    expect(await acceptInvitation({ token })).toMatchObject({
      ok: false,
      error: { code: "INVITATION_REVOKED" },
    });

    loginAs(owner, workspace.id);
    expect(await resendInvitation({ invitationId })).toMatchObject({
      ok: false,
      error: { code: "INVITATION_REVOKED" },
    });
    expect(await revokeInvitation({ invitationId })).toMatchObject({
      ok: false,
      error: { code: "INVITATION_REVOKED" },
    });
    const audits = await db.auditLog.findMany({
      where: { workspaceId: workspace.id, action: "member.invitation_revoked" },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ entityId: invitationId, actorUserId: owner.id });
  });

  it("acceptInvitation: token kedaluwarsa, belum verifikasi email, tanpa sesi, dan kursi penuh ditolak", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "AcceptErr");
    const invitee = await createUser(db, "ExpInvitee");
    loginAs(owner, workspace.id);

    const invited = await inviteMember({ email: invitee.email, role: "EDITOR" });
    if (!invited.ok) throw new Error(invited.error.message);
    const invitationId = invited.data.invitationId;
    const token = extractInviteToken(state.jobs[0]);

    // Tanpa sesi.
    state.session = null;
    expect(await acceptInvitation({ token })).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });

    // Email belum terverifikasi.
    loginAs(invitee, workspace.id, { emailVerified: false });
    expect(await acceptInvitation({ token })).toMatchObject({
      ok: false,
      error: { code: "EMAIL_NOT_VERIFIED" },
    });

    // Token tidak dikenal.
    loginAs(invitee, workspace.id);
    expect(await acceptInvitation({ token: "x".repeat(43) })).toMatchObject({
      ok: false,
      error: { code: "INVITATION_INVALID" },
    });
    expect(await acceptInvitation({ token: "short" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });

    // Kedaluwarsa: status EXPIRED disimpan dan token ditolak.
    await db.workspaceInvitation.update({
      where: { id: invitationId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await acceptInvitation({ token })).toMatchObject({
      ok: false,
      error: { code: "INVITATION_EXPIRED" },
    });
    expect(
      (await db.workspaceInvitation.findUniqueOrThrow({ where: { id: invitationId } })).status,
    ).toBe("EXPIRED");
    loginAs(owner, workspace.id);
    expect(await resendInvitation({ invitationId })).toMatchObject({
      ok: false,
      error: { code: "INVITATION_EXPIRED" },
    });

    // Kursi penuh saat diterima (4 anggota + 1 undangan, lalu anggota ke-5 masuk langsung).
    const { owner: owner2, workspace: workspace2 } = await createWorkspace(db, "Full");
    await addMember(db, workspace2.id, "EDITOR", "f1");
    await addMember(db, workspace2.id, "EDITOR", "f2");
    await addMember(db, workspace2.id, "EDITOR", "f3");
    const invitee2 = await createUser(db, "FullInvitee");
    loginAs(owner2, workspace2.id);
    const invited2 = await inviteMember({ email: invitee2.email, role: "EDITOR" });
    if (!invited2.ok) throw new Error(invited2.error.message);
    const token2 = extractInviteToken(state.jobs.at(-1));
    await addMember(db, workspace2.id, "EDITOR", "f4");
    expect(
      await db.workspaceMember.count({ where: { workspaceId: workspace2.id } }),
    ).toBe(5);

    loginAs(invitee2, workspace2.id);
    expect(await acceptInvitation({ token: token2 })).toMatchObject({
      ok: false,
      error: { code: "SEAT_LIMIT_REACHED" },
    });
    expect(
      await db.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: workspace2.id, userId: invitee2.id } },
      }),
    ).toBeNull();
    expect(
      (await db.workspaceInvitation.findUniqueOrThrow({ where: { id: invited2.data.invitationId } }))
        .status,
    ).toBe("PENDING");
  });

  it("inviteMember: kuota 5 kursi (anggota + PENDING), undangan ganda, email anggota, role & izin", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Quota");
    loginAs(owner, workspace.id);

    for (let i = 0; i < 4; i += 1) {
      const result = await inviteMember({
        email: `quota-${i}-${randomUUID().slice(0, 6)}@example.test`,
        role: "EDITOR",
      });
      expect(result.ok).toBe(true);
    }
    expect(state.jobs).toHaveLength(4);

    // Kursi penuh: 1 owner + 4 undangan PENDING = 5.
    expect(
      await inviteMember({ email: `over-${randomUUID().slice(0, 6)}@example.test`, role: "EDITOR" }),
    ).toMatchObject({ ok: false, error: { code: "SEAT_LIMIT_REACHED" } });

    // Duplikat tetap ditolak dengan kode spesifik meski kursi penuh.
    expect(await inviteMember({ email: owner.email, role: "EDITOR" })).toMatchObject({
      ok: false,
      error: { code: "ALREADY_MEMBER" },
    });
    const pendingInvite = await db.workspaceInvitation.findFirstOrThrow({
      where: { workspaceId: workspace.id, status: "PENDING" },
    });
    expect(
      await inviteMember({ email: pendingInvite.email.toUpperCase(), role: "ADMIN" }),
    ).toMatchObject({ ok: false, error: { code: "INVITATION_ALREADY_PENDING" } });

    // Role OWNER lewat undangan dan input invalid ditolak validasi.
    expect(
      await inviteMember({ email: "x@example.test", role: "OWNER" as unknown as "ADMIN" }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(await inviteMember({ email: "bukan-email", role: "EDITOR" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });

    // Izin: Editor/Approver ditolak; Admin boleh mengundang.
    const { owner: owner2, workspace: workspace2 } = await createWorkspace(db, "Perm");
    const admin = await addMember(db, workspace2.id, "ADMIN", "admin");
    const editor = await addMember(db, workspace2.id, "EDITOR", "editor");
    const approver = await addMember(db, workspace2.id, "APPROVER", "approver");

    loginAs(editor.user, workspace2.id);
    expect(
      await inviteMember({ email: `x-${randomUUID().slice(0, 5)}@example.test`, role: "EDITOR" }),
    ).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    loginAs(approver.user, workspace2.id);
    expect(
      await inviteMember({ email: `y-${randomUUID().slice(0, 5)}@example.test`, role: "EDITOR" }),
    ).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });

    loginAs(admin.user, workspace2.id);
    const adminInvite = await inviteMember({
      email: `admin-invite-${randomUUID().slice(0, 5)}@example.test`,
      role: "APPROVER",
    });
    expect(adminInvite.ok).toBe(true);
    loginAs(owner2, workspace2.id);
    expect(
      await db.workspaceInvitation.count({ where: { workspaceId: workspace2.id } }),
    ).toBe(1);
  });

  it("changeMemberRole: batas Admin, transfer OWNER atomik, dan last-owner guard", async () => {
    const db = await loadDb();
    const { owner, ownerMember, workspace } = await createWorkspace(db, "Role");
    const admin = await addMember(db, workspace.id, "ADMIN", "admin");
    const editor = await addMember(db, workspace.id, "EDITOR", "editor");
    const approver = await addMember(db, workspace.id, "APPROVER", "approver");

    // Owner promosikan EDITOR -> ADMIN.
    loginAs(owner, workspace.id);
    const promoted = await changeMemberRole({ memberId: editor.member.id, role: "ADMIN" });
    expect(promoted).toEqual({
      ok: true,
      data: { memberId: editor.member.id, userId: editor.user.id, role: "ADMIN" },
    });
    expect(
      (await db.workspaceMember.findUniqueOrThrow({ where: { id: editor.member.id } })).role,
    ).toBe("ADMIN");

    // Admin boleh mengubah APPROVER -> EDITOR, tetapi tidak menyentuh ADMIN/OWNER
    // dan tidak boleh memberi peran ADMIN/OWNER.
    loginAs(admin.user, workspace.id);
    const editorApprover = await changeMemberRole({
      memberId: approver.member.id,
      role: "EDITOR",
    });
    expect(editorApprover.ok).toBe(true);
    expect(
      await changeMemberRole({ memberId: ownerMember.id, role: "EDITOR" }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ROLE_CHANGE" } });
    expect(
      await changeMemberRole({ memberId: admin.member.id, role: "EDITOR" }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ROLE_CHANGE" } });
    expect(
      await changeMemberRole({ memberId: editor.member.id, role: "EDITOR" }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ROLE_CHANGE" } });
    const otherEditor = await addMember(db, workspace.id, "EDITOR", "othereditor");
    loginAs(admin.user, workspace.id);
    expect(
      await changeMemberRole({ memberId: otherEditor.member.id, role: "ADMIN" }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ROLE_CHANGE" } });
    expect(
      await changeMemberRole({ memberId: otherEditor.member.id, role: "OWNER" }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ROLE_CHANGE" } });
    expect(await changeMemberRole({ memberId: randomUUID(), role: "EDITOR" })).toMatchObject({
      ok: false,
      error: { code: "MEMBER_NOT_FOUND" },
    });

    // Editor/Approver tidak boleh memanggil action.
    loginAs(otherEditor.user, workspace.id);
    expect(
      await changeMemberRole({ memberId: editor.member.id, role: "EDITOR" }),
    ).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });

    // Last-owner guard: owner tunggal tidak dapat diturunkan (termasuk diri sendiri).
    loginAs(owner, workspace.id);
    expect(
      await changeMemberRole({ memberId: ownerMember.id, role: "EDITOR" }),
    ).toMatchObject({ ok: false, error: { code: "LAST_OWNER_CANNOT_BE_REMOVED" } });
    expect(
      (await db.workspaceMember.findUniqueOrThrow({ where: { id: ownerMember.id } })).role,
    ).toBe("OWNER");

    // Transfer kepemilikan: target jadi OWNER, Owner lama jadi ADMIN dalam satu transaksi.
    const transferTarget = await addMember(db, workspace.id, "EDITOR", "transfer");
    loginAs(owner, workspace.id);
    const transferred = await changeMemberRole({
      memberId: transferTarget.member.id,
      role: "OWNER",
    });
    expect(transferred).toEqual({
      ok: true,
      data: { memberId: transferTarget.member.id, userId: transferTarget.user.id, role: "OWNER" },
    });
    expect(
      (await db.workspaceMember.findUniqueOrThrow({ where: { id: transferTarget.member.id } })).role,
    ).toBe("OWNER");
    expect(
      (await db.workspaceMember.findUniqueOrThrow({ where: { id: ownerMember.id } })).role,
    ).toBe("ADMIN");
    expect(
      await db.workspaceMember.count({ where: { workspaceId: workspace.id, role: "OWNER" } }),
    ).toBe(1);
    const transferAudits = await db.auditLog.findMany({
      where: { workspaceId: workspace.id, action: "member.role_changed" },
    });
    const transferAuditRows = transferAudits.filter((a) => {
      const meta = a.metadata as Record<string, unknown> | null;
      return meta?.transferOwnership === true;
    });
    expect(transferAuditRows).toHaveLength(2);

    // Mantan owner (kini ADMIN) tidak bisa menurunkan OWNER baru.
    loginAs(owner, workspace.id);
    expect(
      await changeMemberRole({ memberId: transferTarget.member.id, role: "EDITOR" }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ROLE_CHANGE" } });

    // Dua owner: owner boleh menurunkan owner lain, bukan last-owner.
    const coOwner = await addMember(db, workspace.id, "OWNER", "coowner");
    loginAs(transferTarget.user, workspace.id);
    const demotedCoOwner = await changeMemberRole({
      memberId: coOwner.member.id,
      role: "ADMIN",
    });
    expect(demotedCoOwner.ok).toBe(true);
    expect(
      (await db.workspaceMember.findUniqueOrThrow({ where: { id: coOwner.member.id } })).role,
    ).toBe("ADMIN");

    // Target workspace lain diperlakukan tidak ada.
    const { workspace: otherWorkspace } = await createWorkspace(db, "Other");
    const foreignMember = await addMember(db, otherWorkspace.id, "EDITOR", "foreign");
    loginAs(transferTarget.user, workspace.id);
    expect(
      await changeMemberRole({ memberId: foreignMember.member.id, role: "ADMIN" }),
    ).toMatchObject({ ok: false, error: { code: "MEMBER_NOT_FOUND" } });
  });

  it("removeMember: batas peran, OWNER tidak bisa dikeluarkan, approval pending tetap aman", async () => {
    const db = await loadDb();
    const { owner, ownerMember, workspace } = await createWorkspace(db, "Remove");
    const admin = await addMember(db, workspace.id, "ADMIN", "admin");
    const editor = await addMember(db, workspace.id, "EDITOR", "editor");
    const approver = await addMember(db, workspace.id, "APPROVER", "approver");
    const coOwner = await addMember(db, workspace.id, "OWNER", "coowner");

    // Konten dengan pengajuan PENDING_APPROVAL oleh editor yang akan dikeluarkan.
    const pendingContent = await db.content.create({
      data: {
        workspaceId: workspace.id,
        authorId: editor.user.id,
        kind: "PAGE_POST",
        title: "Menunggu persetujuan",
        caption: "Caption",
        status: "PENDING_APPROVAL",
      },
    });

    loginAs(owner, workspace.id);
    expect(await removeMember({ memberId: ownerMember.id })).toMatchObject({
      ok: false,
      error: { code: "LAST_OWNER_CANNOT_BE_REMOVED" },
    });
    expect(await removeMember({ memberId: coOwner.member.id })).toMatchObject({
      ok: false,
      error: { code: "LAST_OWNER_CANNOT_BE_REMOVED" },
    });
    expect(await removeMember({ memberId: admin.member.id })).toEqual({
      ok: true,
      data: { memberId: admin.member.id },
    });
    expect(await removeMember({ memberId: editor.member.id })).toEqual({
      ok: true,
      data: { memberId: editor.member.id },
    });
    expect(
      await db.workspaceMember.findUnique({ where: { id: editor.member.id } }),
    ).toBeNull();
    // User dan konten tidak ikut terhapus; reviewer lain masih ada.
    expect(await db.user.findUnique({ where: { id: editor.user.id } })).not.toBeNull();
    const contentAfter = await db.content.findUniqueOrThrow({ where: { id: pendingContent.id } });
    expect(contentAfter.status).toBe("PENDING_APPROVAL");
    expect(contentAfter.authorId).toBe(editor.user.id);
    expect(
      await db.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: workspace.id, userId: approver.user.id } },
      }),
    ).not.toBeNull();

    // Admin: boleh mengeluarkan EDITOR/APPROVER, tidak boleh ADMIN/OWNER.
    const editor2 = await addMember(db, workspace.id, "EDITOR", "editor2");
    const approver2 = await addMember(db, workspace.id, "APPROVER", "approver2");
    const admin2 = await addMember(db, workspace.id, "ADMIN", "admin2");
    loginAs(admin2.user, workspace.id);
    expect(await removeMember({ memberId: editor2.member.id })).toMatchObject({ ok: true });
    expect(await removeMember({ memberId: approver2.member.id })).toMatchObject({ ok: true });
    expect(await removeMember({ memberId: admin.member.id })).toMatchObject({
      ok: false,
      error: { code: "MEMBER_NOT_FOUND" }, // admin sudah dikeluarkan owner sebelumnya
    });
    expect(await removeMember({ memberId: admin2.member.id })).toMatchObject({
      ok: false,
      error: { code: "INVALID_ROLE_CHANGE" },
    });
    expect(
      await removeMember({ memberId: (await addMember(db, workspace.id, "ADMIN", "admin3")).member.id }),
    ).toMatchObject({ ok: false, error: { code: "INVALID_ROLE_CHANGE" } });
    expect(await removeMember({ memberId: ownerMember.id })).toMatchObject({
      ok: false,
      error: { code: "LAST_OWNER_CANNOT_BE_REMOVED" },
    });

    // Editor/Approver ditolak; target lintas workspace 404.
    loginAs(approver.user, workspace.id);
    expect(await removeMember({ memberId: editor2.member.id })).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
    const { owner: ownerB, workspace: workspaceB } = await createWorkspace(db, "RemoveB");
    void ownerB;
    const foreign = await addMember(db, workspaceB.id, "EDITOR", "foreign2");
    loginAs(owner, workspace.id);
    expect(await removeMember({ memberId: foreign.member.id })).toMatchObject({
      ok: false,
      error: { code: "MEMBER_NOT_FOUND" },
    });

    const removedAudits = await db.auditLog.findMany({
      where: { workspaceId: workspace.id, action: "member.removed" },
    });
    expect(removedAudits.length).toBeGreaterThanOrEqual(3);
    expect(removedAudits.every((a) => a.actorUserId !== null)).toBe(true);
  });
});
