import { describe, expect, it } from "vitest";
import { TIMEZONE_OPTIONS } from "@autoposter/core";
import { timezoneOptions } from "./settings-utils";

describe("timezoneOptions", () => {
  it("memuat daftar kurasi dan menyertakan zona saat ini bila belum ada", () => {
    expect(timezoneOptions("Asia/Jakarta")).toEqual([...TIMEZONE_OPTIONS]);
    const custom = timezoneOptions("Africa/Cairo");
    expect(custom).toContain("Africa/Cairo");
    expect(custom).toContain("Asia/Jakarta");
    expect(custom.at(-1)).toBe("Africa/Cairo");
  });
});
