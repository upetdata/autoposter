import { describe, expect, it } from "vitest";
import {
  isScheduleTooSoon,
  localDateTimeToDate,
  toDateTimeLocalValue,
} from "./schedule-utils";

describe("schedule-utils", () => {
  it("mengonversi ISO ke nilai datetime-local sesuai zona waktu workspace", () => {
    expect(toDateTimeLocalValue("2027-01-05T03:00:00.000Z", "Asia/Jakarta")).toBe(
      "2027-01-05T10:00",
    );
    expect(toDateTimeLocalValue("2027-01-05T03:00:00.000Z", "America/New_York")).toBe(
      "2027-01-04T22:00",
    );
    expect(toDateTimeLocalValue("bukan-tanggal", "Asia/Jakarta")).toBe("");
  });

  it("mengonversi datetime-local zona workspace kembali ke Date UTC", () => {
    expect(localDateTimeToDate("2027-01-05T10:00", "Asia/Jakarta")?.toISOString()).toBe(
      "2027-01-05T03:00:00.000Z",
    );
    expect(localDateTimeToDate("2027-01-04T22:00", "America/New_York")?.toISOString()).toBe(
      "2027-01-05T03:00:00.000Z",
    );
    expect(localDateTimeToDate("", "Asia/Jakarta")).toBeNull();
  });

  it("menolak jadwal kurang dari 10 menit dari sekarang", () => {
    const now = Date.parse("2027-01-05T03:00:00.000Z");
    expect(isScheduleTooSoon(new Date(now + 9 * 60_000), now)).toBe(true);
    expect(isScheduleTooSoon(new Date(now + 10 * 60_000), now)).toBe(false);
  });
});
