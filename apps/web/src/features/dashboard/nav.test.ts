import { describe, expect, it } from "vitest";
import { visibleNavItems } from "./nav";

describe("menu sidebar role-aware", () => {
  it("Owner dan Admin melihat semua menu termasuk Persetujuan", () => {
    for (const role of ["OWNER", "ADMIN"] as const) {
      const labels = visibleNavItems(role).map((item) => item.label);
      expect(labels).toEqual([
        "Dashboard",
        "Konten",
        "Kalender",
        "Halaman",
        "Persetujuan",
        "Tim",
        "Notifikasi",
        "Pengaturan",
      ]);
      const hrefs = visibleNavItems(role).map((item) => item.href);
      expect(hrefs).toEqual([
        "/dashboard",
        "/content",
        "/calendar",
        "/pages",
        "/approvals",
        "/team",
        "/notifications",
        "/settings",
      ]);
    }
  });

  it("Approver melihat Persetujuan tetapi bukan menu manajemen khusus", () => {
    const labels = visibleNavItems("APPROVER").map((item) => item.label);
    expect(labels).toContain("Persetujuan");
    expect(labels).toContain("Tim");
    expect(labels).toContain("Pengaturan");
  });

  it("Editor tidak melihat menu Persetujuan, menu lain tetap ada", () => {
    const labels = visibleNavItems("EDITOR").map((item) => item.label);
    expect(labels).not.toContain("Persetujuan");
    expect(labels).toEqual([
      "Dashboard",
      "Konten",
      "Kalender",
      "Halaman",
      "Tim",
      "Notifikasi",
      "Pengaturan",
    ]);
  });
});
