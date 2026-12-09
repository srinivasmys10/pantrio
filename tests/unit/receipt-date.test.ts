import { describe, expect, it } from "vitest";
import { orderForLocale, parseReceiptDate } from "@/lib/receipt-date";

const today = "2026-12-08";
const read = (t: unknown, order: "DMY" | "MDY" = "DMY") => parseReceiptDate(t, { today, order });

describe("parseReceiptDate", () => {
  it.each([
    ["05/12/26", "2026-12-05"], ["05/12/2026", "2026-12-05"], ["05.12.26", "2026-12-05"], ["5-12-26", "2026-12-05"], ["2026-12-05", "2026-12-05"], ["2026/12/05", "2026-12-05"],
    ["5 Dec 2026", "2026-12-05"], ["05-DEC-26", "2026-12-05"], ["8th December 2026", "2026-12-08"], ["Tue 8 Dec 26", "2026-12-08"],
    ["Dec 5, 2026", "2026-12-05"], ["December 8, 2026", "2026-12-08"], ["Dec. 5 2026", "2026-12-05"], ["  05/12/2026  ", "2026-12-05"],
  ])("reads %j as %s", (text, want) => expect(read(text)).toBe(want));

  it("finds the date inside surrounding receipt text and ignores the time", () => {
    expect(read("TAX INVOICE 01/12/26 14:32 REG 3")).toBe("2026-12-01");
    expect(read("01/02/26 14:32")).toBe("2026-02-01");
  });

  it("returns null rather than guessing", () => {
    for (const bad of ["", "   ", null, undefined, 20261205, {}, "no date here", "051226", "05/12", "5 Foo 2026", "29/02/26", "31/04/26", "00/12/26", "32/12/26"]) expect(read(bad)).toBeNull();
  });
  it("rejects dates in the future (allowing 1 day for time zones) and over a year old", () => {
    expect(read("09/12/2026")).toBe("2026-12-09");
    expect(read("25/12/2026")).toBeNull(); // 25 Dec: after today, and there's no 12th-of-25th reading
    expect(read("31/12/26")).toBeNull();
    expect(read("08/12/2025")).toBe("2025-12-08"); // exactly 365 days
    expect(read("07/12/2025")).toBeNull(); // 366
    expect(read("05/12/2024")).toBeNull();
  });
  it("accepts a leap day", () => expect(parseReceiptDate("29/02/28", { today: "2028-03-05" })).toBe("2028-02-29"));

  describe("day/month order", () => {
    it("day-first by default, month-first for the US", () => {
      expect(read("03/04/26")).toBe("2026-04-03");
      expect(read("03/04/26", "MDY")).toBe("2026-03-04");
    });
    it("a value that can only be a month-first date is still read correctly", () => {
      expect(read("11/20/26")).toBe("2026-11-20");
      expect(read("20/11/26", "MDY")).toBe("2026-11-20");
    });
    it("prefers the reading from the last few weeks when both are plausible", () => {
      expect(read("12/07/26")).toBe("2026-12-07"); // not 12 July
      expect(read("07/12/26")).toBe("2026-12-07");
      expect(read("05/12/2026", "MDY")).toBe("2026-12-05");
    });
    it("when the day-first reading is in the future, the other reading is used if it is plausible", () => {
      expect(read("10/12/2026")).toBe("2026-10-12"); // 10 Dec is after today, so 12 Oct
    });
    it("year-first with swapped day and month falls back to the other reading", () => expect(read("2026-13-05")).toBe("2026-05-13"));
  });
});

describe("orderForLocale", () => {
  it.each([["en-US", "MDY"], ["en-us", "MDY"], ["en-PH", "MDY"], ["en-AU", "DMY"], ["en-GB", "DMY"], ["en-NZ", "DMY"], ["fr-FR", "DMY"], ["en", "DMY"], ["en-USA", "DMY"]])("%s -> %s", (l, want) => expect(orderForLocale(l)).toBe(want));
  it("defaults to day-first with no locale", () => {
    expect(orderForLocale(undefined)).toBe("DMY");
    expect(orderForLocale(null)).toBe("DMY");
    expect(orderForLocale("")).toBe("DMY");
  });
});
