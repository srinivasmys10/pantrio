/**
 * The Content-Security-Policy for production builds. It limits where a page can load things from and send data to,
 * so a script that did get injected couldn't send your data to someone else's server.
 *
 * Honest limits: Next.js's own inline scripts and React's inline styles need 'unsafe-inline' (pages are static, so
 * per-request nonces aren't possible), so this does not stop injected inline script from running; it blocks eval,
 * outside scripts, outside connections, outside images, plugins, framing and form posts to other sites.
 */
export function buildCsp(supabaseUrl: string | undefined): string {
  let supabase: URL | null = null;
  try {
    supabase = supabaseUrl ? new URL(supabaseUrl) : null;
  } catch {
    supabase = null;
  }
  const http = supabase ? supabase.origin : "";
  const ws = supabase ? `${supabase.protocol === "https:" ? "wss:" : "ws:"}//${supabase.host}` : "";
  const list = (...v: string[]) => v.filter(Boolean).join(" ");

  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    // product photos come from Open Food Facts (https only); receipt photos from your own Supabase project
    `img-src ${list("'self'", "data:", "blob:", http, "https://*.openfoodfacts.org")}`,
    "font-src 'self'",
    `connect-src ${list("'self'", http, ws, "https://world.openfoodfacts.org")}`,
    "media-src 'self' blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

/** What development gets: dev builds need eval and a live-reload socket, so only the safe parts apply. */
export const DEV_CSP = "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
