import { describe, expect, it } from "vitest";
import {
  canChangeMemberRole,
  canRemoveMember,
  resolveInvitationState,
  roleOptions,
  type TeamActor,
  type TeamMemberSummary,
} from "./team-utils";

const owner: TeamActor = { userId: "owner-1", role: "OWNER" };
const admin: TeamActor = { userId: "admin-1", role: "ADMIN" };
const editor: TeamActor = { userId: "editor-1", role: "EDITOR" };

const target = (overrides: Partial<TeamMemberSummary> = {}): TeamMemberSummary => ({
  id: "member-x",
  userId: "user-x",
  role: "EDITOR",
  ...overrides,
});

describe("hak kelola tim di UI", () => {
  it("Owner bisa mengubah peran anggota lain dan transfer kepemilikan", () => {
    expect(roleOptions(owner, target({ role: "EDITOR" }))).toEqual([
      "ADMIN",
      "EDITOR",
      "APPROVER",
      "OWNER",
    ]);
    expect(canChangeMemberRole(owner, target({ role: "ADMIN" }))).toBe(true);
    expect(canChangeMemberRole(owner, target({ role: "OWNER" }))).toBe(true);
  });

  it("Owner tidak bisa mengubah peran diri sendiri lewat UI", () => {
    expect(canChangeMemberRole(owner, target({ userId: owner.userId, role: "OWNER" }))).toBe(false);
    expect(roleOptions(owner, target({ userId: owner.userId, role: "OWNER" }))).toEqual([]);
  });

  it("Admin hanya bisa mengubah EDITOR/APPROVER ke EDITOR/APPROVER", () => {
    expect(roleOptions(admin, target({ role: "EDITOR" }))).toEqual(["EDITOR", "APPROVER"]);
    expect(roleOptions(admin, target({ role: "APPROVER" }))).toEqual(["EDITOR", "APPROVER"]);
    expect(roleOptions(admin, target({ role: "ADMIN" }))).toEqual([]);
    expect(roleOptions(admin, target({ role: "OWNER" }))).toEqual([]);
  });

  it("Editor/Approver tidak mendapat aksi apa pun", () => {
    expect(roleOptions(editor, target())).toEqual([]);
    expect(canRemoveMember(editor, target())).toBe(false);
  });

  it("hak keluarkan anggota sesuai peran dan OWNER tidak bisa dikeluarkan", () => {
    expect(canRemoveMember(owner, target({ role: "ADMIN" }))).toBe(true);
    expect(canRemoveMember(owner, target({ role: "OWNER" }))).toBe(false);
    expect(canRemoveMember(owner, target({ userId: owner.userId, role: "OWNER" }))).toBe(false);
    expect(canRemoveMember(admin, target({ role: "EDITOR" }))).toBe(true);
    expect(canRemoveMember(admin, target({ role: "APPROVER" }))).toBe(true);
    expect(canRemoveMember(admin, target({ role: "ADMIN" }))).toBe(false);
    expect(canRemoveMember(admin, target({ role: "OWNER" }))).toBe(false);
  });
});

describe("resolveInvitationState", () => {
  const now = new Date("2026-12-28T10:00:00.000Z");
  const session = { email: "User@Example.Test", emailVerified: true };
  const base = {
    status: "PENDING" as const,
    email: "user@example.test",
    expiresAt: new Date("2026-12-29T10:00:00.000Z"),
  };

  it("null atau workspace terhapus dianggap tidak valid", () => {
    expect(resolveInvitationState(null, session, now)).toBe("invalid");
    expect(
      resolveInvitationState(
        { ...base, workspaceDeletedAt: new Date("2026-12-01T00:00:00.000Z") },
        session,
        now,
      ),
    ).toBe("invalid");
  });

  it("status REVOKED, ACCEPTED, EXPIRED, dan tanggal lewat dipetakan jelas", () => {
    expect(resolveInvitationState({ ...base, status: "REVOKED" }, session, now)).toBe("revoked");
    expect(resolveInvitationState({ ...base, status: "ACCEPTED" }, session, now)).toBe("accepted");
    expect(resolveInvitationState({ ...base, status: "EXPIRED" }, session, now)).toBe("expired");
    expect(
      resolveInvitationState({ ...base, expiresAt: new Date("2026-12-28T09:59:59.000Z") }, session, now),
    ).toBe("expired");
  });

  it("email beda (case-insensitive) ditolak sebelum cek verifikasi", () => {
    expect(
      resolveInvitationState(base, { email: "other@example.test", emailVerified: false }, now),
    ).toBe("email_mismatch");
    expect(resolveInvitationState(base, { email: "user@example.test", emailVerified: false }, now)).toBe(
      "email_unverified",
    );
  });

  it("email sama dan terverifikasi siap diterima", () => {
    expect(resolveInvitationState(base, session, now)).toBe("ready");
  });
});
