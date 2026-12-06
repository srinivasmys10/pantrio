/**
 * Reads the purchase date as printed on a receipt. Returns an ISO date only when it is plausible,
 * otherwise null (the app then uses the day the photo was taken). Never guesses.
 *
 * Why this exists: "05/12/2026" is 5 December in Australia but 12 May in the US. Models tend to
 * read it the US way, which put purchases ~7 months in the past.
 */

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const MAX_AGE_DAYS = 365; // older than a year: almost certainly misread
const RECENT_DAYS = 45; // receipts are usually scanned within a few weeks

export type DateOrder = "DMY" | "MDY";

/** Only the US (and a few others) write the month first. Australia, UK, India, NZ... are day-first. */
export const orderForLocale = (locale?: string | null): DateOrder => (/-(US|PH)\b/i.test(locale ?? "") ? "MDY" : "DMY");

function toISO(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null; // e.g. 31/02
  return dt.toISOString().slice(0, 10);
}

const daysBetween = (later: string, earlier: string) => Math.round((Date.parse(later) - Date.parse(earlier)) / 86_400_000);

const monthNumber = (word: string) => MONTHS[word.slice(0, 3)] ?? null;

/** All readings of the text, most likely first. */
function readings(text: string, order: DateOrder): string[] {
  const t = text.trim().toLowerCase();
  const out: (string | null)[] = [];
  let m: RegExpMatchArray | null;

  if ((m = t.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/))) {
    // 2026-12-05 (year first is always year-month-day, but allow a swapped reading as a fallback)
    const [y, a, b] = [+m[1], +m[2], +m[3]];
    out.push(toISO(y, a, b), toISO(y, b, a));
  } else if ((m = t.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/))) {
    // 05/12/2026 or 05.12.26
    const [a, b, y] = [+m[1], +m[2], +m[3]];
    out.push(order === "DMY" ? toISO(y, b, a) : toISO(y, a, b), order === "DMY" ? toISO(y, a, b) : toISO(y, b, a));
  } else if ((m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s\-/.]*([a-z]{3,9})\.?[\s\-/.,]*(\d{4}|\d{2})\b/)) && monthNumber(m[2])) {
    // 5 Dec 2026, 05-DEC-26
    out.push(toISO(+m[3], monthNumber(m[2])!, +m[1]));
  } else if ((m = t.match(/\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}|\d{2})\b/)) && monthNumber(m[1])) {
    // Dec 5, 2026
    out.push(toISO(+m[3], monthNumber(m[1])!, +m[2]));
  }
  return [...new Set(out.filter((d): d is string => !!d))];
}

export function parseReceiptDate(
  text: unknown,
  { today, order = "DMY" }: { today: string; order?: DateOrder },
): string | null {
  if (typeof text !== "string" || !text.trim()) return null;
  const plausible = readings(text, order).filter((d) => {
    const age = daysBetween(today, d);
    return age >= -1 && age <= MAX_AGE_DAYS; // not in the future, not ancient
  });
  // Prefer a reading from the last few weeks, then the local reading order.
  return plausible.find((d) => daysBetween(today, d) <= RECENT_DAYS) ?? plausible[0] ?? null;
}
