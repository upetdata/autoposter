import { describe, expect, it } from "vitest";
import {
  getConnectAvailability,
  getPageQuotaSummary,
  resolvePagesBanner,
} from "./pages-utils";

describe("resolvePagesBanner", () => {
  it("menampilkan banner sukses saat connect=1", () => {
    expect(resolvePagesBanner({ connect: "1" })?.tone).toBe("success");
  });

  it("memetakan reason OAuth yang ditolak", () => {
    expect(
      resolvePagesBanner({ connect: "error", reason: "access_denied" }),
    ).toEqual({
      tone: "error",
      message: "Izin akses ke Facebook ditolak. Tidak ada data yang disimpan.",
    });
    expect(resolvePagesBanner({ connect: "error", reason: "meta_account_limit" })?.message).toContain(
      "3 akun Meta",
    );
    expect(resolvePagesBanner({ connect: "error", reason: "unknown" })?.message).toContain(
      "Gagal menghubungkan akun Meta",
    );
  });

  it("memetakan error mulai OAuth", () => {
    expect(resolvePagesBanner({ error: "email_not_verified" })?.message).toContain(
      "Verifikasi email",
    );
    expect(resolvePagesBanner({ error: "meta_account_limit" })?.message).toContain("3 akun Meta");
    expect(resolvePagesBanner({ error: "other" })?.message).toContain("Gagal memulai koneksi");
  });

  it("null bila tidak ada parameter", () => {
    expect(resolvePagesBanner({})).toBeNull();
  });
});

describe("getConnectAvailability", () => {
  const base = {
    canManage: true,
    emailVerified: true,
    activeMetaAccountCount: 0,
    activePageCount: 0,
  };

  it("mengizinkan Owner/Admin dengan email terverifikasi di bawah kuota", () => {
    expect(getConnectAvailability(base)).toEqual({ allowed: true, reason: null });
  });

  it("menolak non-Owner/Admin", () => {
    expect(getConnectAvailability({ ...base, canManage: false }).allowed).toBe(false);
  });

  it("menolak email belum terverifikasi", () => {
    expect(getConnectAvailability({ ...base, emailVerified: false }).allowed).toBe(false);
  });

  it("menonaktifkan saat kuota 3 akun atau 5 Halaman penuh", () => {
    const accountFull = getConnectAvailability({ ...base, activeMetaAccountCount: 3 });
    expect(accountFull.allowed).toBe(false);
    expect(accountFull.reason).toContain("3 akun Meta");

    const pageFull = getConnectAvailability({ ...base, activePageCount: 5 });
    expect(pageFull.allowed).toBe(false);
    expect(pageFull.reason).toContain("5 Halaman");
  });
});

describe("getPageQuotaSummary", () => {
  it("menghitung pilihan baru dan sisa kuota", () => {
    expect(
      getPageQuotaSummary({
        activePageCount: 3,
        activeFbPageIds: ["a", "b", "c"],
        selectedFbPageIds: ["a", "d", "e"],
      }),
    ).toEqual({ remaining: 0, additionalSelected: 2, exceeded: false });
  });

  it("menandai exceeded bila pilihan baru melewati kuota", () => {
    expect(
      getPageQuotaSummary({
        activePageCount: 4,
        activeFbPageIds: ["a", "b", "c", "d"],
        selectedFbPageIds: ["e", "f"],
      }),
    ).toEqual({ remaining: 0, additionalSelected: 2, exceeded: true });
  });
});
