import { describe, expect, it } from "vitest";
import { DEV_CSP, buildCsp } from "@/lib/csp";

const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `))?.slice(name.length + 1).split(" ") ?? [];

describe("buildCsp", () => {
  const csp = buildCsp("https://abcd.supabase.co");
  it("allows connections only to Pantrio, your Supabase project (incl. live sync) and Open Food Facts", () => {
    expect(directive(csp, "connect-src")).toEqual(["'self'", "https://abcd.supabase.co", "wss://abcd.supabase.co", "https://world.openfoodfacts.org"]);
  });
  it("allows images from Pantrio, your own photos, your Supabase Storage and Open Food Facts only", () => {
    expect(directive(csp, "img-src")).toEqual(["'self'", "data:", "blob:", "https://abcd.supabase.co", "https://*.openfoodfacts.org"]);
  });
  it("never allows eval or scripts from other sites", () => {
    const s = directive(csp, "script-src");
    expect(s).toEqual(["'self'", "'unsafe-inline'"]);
    expect(csp).not.toContain("unsafe-eval");
  });
  it("blocks framing, plugins, <base> tricks and form posts to other sites", () => {
    expect(directive(csp, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(csp, "object-src")).toEqual(["'none'"]);
    expect(directive(csp, "base-uri")).toEqual(["'self'"]);
    expect(directive(csp, "form-action")).toEqual(["'self'"]);
  });
  it("falls back to self for anything not listed", () => expect(directive(csp, "default-src")).toEqual(["'self'"]));
  it("uses ws:// for a local http Supabase", () => {
    const local = buildCsp("http://localhost:54321");
    expect(directive(local, "connect-src")).toContain("ws://localhost:54321");
    expect(directive(local, "connect-src")).toContain("http://localhost:54321");
  });
  it.each([[undefined], [""], ["not a url"]])("with no usable Supabase URL (%j) adds no extra origin, and stays well-formed", (url) => {
    const c = buildCsp(url);
    expect(directive(c, "connect-src")).toEqual(["'self'", "https://world.openfoodfacts.org"]);
    expect(c).not.toMatch(/;;|; ;|\s{2,}/);
  });
  it("development only gets the parts that don't need eval", () => {
    expect(DEV_CSP).toContain("frame-ancestors 'none'");
    expect(DEV_CSP).not.toContain("script-src");
  });
});
