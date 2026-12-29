import { describe, expect, it } from "vitest";
import { deriveContentStatus } from "./content-state";
import type { PageScheduleStatus } from "./schemas/enums";

const approved = new Date("2026-12-01T00:00:00.000Z");
const all: PageScheduleStatus[] = [
  "SCHEDULED",
  "HELD",
  "PROCESSING",
  "PUBLISHED",
  "FAILED",
  "CANCELLED",
];

describe("deriveContentStatus", () => {
  const cases: Array<{
    name: string;
    schedules: PageScheduleStatus[];
    approvedAt: Date | null;
    expected: ReturnType<typeof deriveContentStatus>;
  }> = [
    {
      name: "semua PUBLISHED",
      schedules: ["PUBLISHED", "PUBLISHED"],
      approvedAt: approved,
      expected: "PUBLISHED",
    },
    {
      name: "semua FAILED",
      schedules: ["FAILED", "FAILED"],
      approvedAt: approved,
      expected: "FAILED",
    },
    {
      name: "PUBLISHED + FAILED",
      schedules: ["PUBLISHED", "FAILED"],
      approvedAt: approved,
      expected: "PARTIALLY_PUBLISHED",
    },
    {
      name: "PUBLISHED + CANCELLED",
      schedules: ["PUBLISHED", "CANCELLED"],
      approvedAt: approved,
      expected: "PARTIALLY_PUBLISHED",
    },
    {
      name: "PUBLISHED + FAILED + CANCELLED",
      schedules: ["PUBLISHED", "FAILED", "CANCELLED"],
      approvedAt: approved,
      expected: "PARTIALLY_PUBLISHED",
    },
    {
      name: "PUBLISHED + SCHEDULED",
      schedules: ["PUBLISHED", "SCHEDULED"],
      approvedAt: approved,
      expected: "SCHEDULED",
    },
    {
      name: "PUBLISHED + HELD",
      schedules: ["PUBLISHED", "HELD"],
      approvedAt: approved,
      expected: "SCHEDULED",
    },
    {
      name: "PROCESSING",
      schedules: ["PROCESSING"],
      approvedAt: approved,
      expected: "PROCESSING",
    },
    {
      name: "PROCESSING + PUBLISHED",
      schedules: ["PROCESSING", "PUBLISHED"],
      approvedAt: approved,
      expected: "PROCESSING",
    },
    {
      name: "SCHEDULED",
      schedules: ["SCHEDULED"],
      approvedAt: approved,
      expected: "SCHEDULED",
    },
    {
      name: "HELD",
      schedules: ["HELD"],
      approvedAt: approved,
      expected: "SCHEDULED",
    },
    {
      name: "HELD + PUBLISHED",
      schedules: ["HELD", "PUBLISHED"],
      approvedAt: approved,
      expected: "SCHEDULED",
    },
    {
      name: "FAILED + CANCELLED",
      schedules: ["FAILED", "CANCELLED"],
      approvedAt: approved,
      expected: "FAILED",
    },
    {
      name: "semua CANCELLED dengan approval valid",
      schedules: ["CANCELLED", "CANCELLED"],
      approvedAt: approved,
      expected: "APPROVED",
    },
    {
      name: "semua CANCELLED tanpa approval",
      schedules: ["CANCELLED"],
      approvedAt: null,
      expected: "DRAFT",
    },
    {
      name: "belum ada jadwal dengan approval valid",
      schedules: [],
      approvedAt: approved,
      expected: "APPROVED",
    },
    {
      name: "belum ada jadwal tanpa approval",
      schedules: [],
      approvedAt: null,
      expected: "DRAFT",
    },
  ];

  for (const item of cases) {
    it(item.name, () => {
      expect(
        deriveContentStatus({ schedules: item.schedules, approvedAt: item.approvedAt }),
      ).toBe(item.expected);
    });
  }

  it("menerima approvedAt sebagai string ISO", () => {
    expect(
      deriveContentStatus({
        schedules: ["CANCELLED"],
        approvedAt: approved.toISOString(),
      }),
    ).toBe("APPROVED");
  });

  it("seluruh kombinasi status jadwal menghasilkan status yang valid", () => {
    const valid = new Set([
      "DRAFT",
      "APPROVED",
      "SCHEDULED",
      "PROCESSING",
      "PUBLISHED",
      "PARTIALLY_PUBLISHED",
      "FAILED",
    ]);
    for (const first of all) {
      for (const second of all) {
        const result = deriveContentStatus({
          schedules: [first, second],
          approvedAt: approved,
        });
        expect(valid.has(result)).toBe(true);
      }
    }
  });
});
