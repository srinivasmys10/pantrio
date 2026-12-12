import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/** Rules about how the code is put together, checked on the source files so a later change can't quietly break them. */
const ROOT = join(__dirname, "../..");
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".next", ".git", "tests", "bench"].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}
const files = walk(ROOT).map((p) => ({ path: relative(ROOT, p), text: readFileSync(p, "utf8") }));
const SERVER_ONLY = ["lib/ai-call.ts", "lib/ai-limits.ts", "lib/server-auth.ts", "lib/gemini.ts", "lib/request-guard.ts", "lib/recipe-parse.ts", "lib/engineer-card-ai.ts"];
const isRoute = (p: string) => /^app\/api\/.+\/route\.ts$/.test(p);

describe("secrets stay on the server", () => {
  const SECRETS = /SUPABASE_SERVICE_ROLE_KEY|GEMINI_API_KEY|CRON_SECRET|SUPABASE_JWT_SECRET/;
  it("are only mentioned in API routes and server-only libraries", () => {
    const leaks = files.filter((f) => SECRETS.test(f.text) && !isRoute(f.path) && !SERVER_ONLY.includes(f.path)).map((f) => f.path);
    expect(leaks).toEqual([]);
  });
  it("are never given a NEXT_PUBLIC_ name (which would ship them to every browser)", () => {
    const bad = files.filter((f) => /NEXT_PUBLIC_\w*(SERVICE|SECRET|GEMINI|JWT|PRIVATE)/i.test(f.text)).map((f) => f.path);
    expect(bad).toEqual([]);
  });
  it("server-only libraries are only imported by API routes or other server-only libraries", () => {
    const re = /from ["'](?:@\/lib|\.)\/(ai-call|ai-limits|server-auth|gemini|request-guard|recipe-parse|engineer-card-ai)["']|from ["']@\/lib\/(ai-call|ai-limits|server-auth|gemini|request-guard|recipe-parse|engineer-card-ai)["']/;
    const bad = files.filter((f) => re.test(f.text) && !isRoute(f.path) && !SERVER_ONLY.includes(f.path)).map((f) => f.path);
    expect(bad).toEqual([]);
  });
  it("no browser-side file ('use client') imports a server-only library", () => {
    const bad = files.filter((f) => /^["']use client["']/.test(f.text.trim()) && /(ai-limits|server-auth|lib\/gemini|request-guard|recipe-parse|engineer-card-ai)["']/.test(f.text)).map((f) => f.path);
    expect(bad).toEqual([]);
  });
});

describe("every API route checks who is calling", () => {
  const routes = files.filter((f) => isRoute(f.path));
  it("finds the routes", () => expect(routes.length).toBeGreaterThanOrEqual(6));
  it.each(routes.map((r) => [r.path, r.text]))("%s", (_p, text) => {
    expect(text).toMatch(/signedIn\(|userFromToken\(/);
  });
  it("and every one is wrapped so a crash returns JSON", () => {
    for (const r of routes) expect(r.text, r.path).toMatch(/guarded\(/);
  });
});

describe("no raw HTML or code execution from data", () => {
  it("dangerouslySetInnerHTML is used only for the fixed theme script", () => {
    const uses = files.filter((f) => f.text.includes("dangerouslySetInnerHTML"));
    expect(uses.map((f) => f.path)).toEqual(["app/layout.tsx"]);
    expect(uses[0].text).toMatch(/__html: themeScript/);
  });
  it("nothing evaluates strings as code", () => {
    const bad = files.filter((f) => /\beval\(|new Function\(|document\.write\(/.test(f.text) && f.path !== "tests").map((f) => f.path);
    expect(bad).toEqual([]);
  });
});
