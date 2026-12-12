export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS: Fetcher;
  SITE_NAME: string;
  /** https://socialwallapp.com — for share previews (absolute links) */
  SITE_URL?: string;
  /** Your Instagram handle, without @ (header link, rules, claim instructions) */
  INSTAGRAM_HANDLE: string;
  /** Who runs the contest, for the official rules (your business's legal name) */
  SPONSOR_NAME: string;
  CONTACT_EMAIL: string;
  /** Cloudflare Turnstile. Empty in local dev = bot checks skipped */
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET?: string;
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
  /** New uploads: "review" (you approve each one, default) or "auto" (live straight away) */
  MODERATION?: string;
}

export const TZ = "America/Los_Angeles";
export const DAY = 24 * 60 * 60 * 1000;

// ── HTML ──
export const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Tagged template that escapes every value except ones wrapped in raw() */
export class Raw {
  constructor(public value: string) {}
  toString() {
    return this.value;
  }
}
export const raw = (s: string) => new Raw(s);
export function html(strings: TemplateStringsArray, ...values: unknown[]): Raw {
  let out = strings[0];
  values.forEach((v, i) => {
    const part = Array.isArray(v) ? v.map((x) => (x instanceof Raw ? x.value : esc(x))).join("") : v instanceof Raw ? v.value : v === false || v == null ? "" : esc(v);
    out += part + strings[i + 1];
  });
  return new Raw(out);
}

export const htmlResponse = (body: Raw | string, status = 200, headers: Record<string, string> = {}) =>
  new Response(String(body), {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      ...headers,
    },
  });

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });

export const redirect = (to: string, headers: Record<string, string> = {}) => new Response(null, { status: 303, headers: { Location: to, ...headers } });

// ── crypto ──
const enc = new TextEncoder();
async function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
const b64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function sign(secret: string, value: string) {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(value));
  return `${value}.${b64url(sig).slice(0, 32)}`;
}
export async function unsign(secret: string, signed: string | null | undefined): Promise<string | null> {
  if (!signed) return null;
  const i = signed.lastIndexOf(".");
  if (i < 1) return null;
  const value = signed.slice(0, i);
  const expected = await sign(secret, value);
  return timingSafeEqual(expected, signed) ? value : null;
}
export function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
export async function sha256(s: string) {
  return b64url(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}
export function randomId(len = 12) {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export const sessionSecret = (env: Env) => env.SESSION_SECRET || "dev-only-session-secret";

/** Hash of the visitor's network (IP), so we can spot vote stuffing without storing IPs */
export async function ipHash(req: Request, env: Env) {
  const ip = req.headers.get("CF-Connecting-IP") || req.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() || "local";
  return (await sha256(`${sessionSecret(env)}|${ip}`)).slice(0, 16);
}

// ── cookies ──
export function getCookie(req: Request, name: string) {
  const header = req.headers.get("Cookie") || "";
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq) === name) return decodeURIComponent(part.slice(eq + 1));
  }
  return null;
}
export function setCookie(name: string, value: string, opts: { maxAge: number; sameSite?: "Lax" | "Strict"; path?: string; secure: boolean }) {
  return [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${opts.path || "/"}`,
    `Max-Age=${opts.maxAge}`,
    "HttpOnly",
    `SameSite=${opts.sameSite || "Lax"}`,
    opts.secure ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}
export const isSecure = (req: Request) => new URL(req.url).protocol === "https:";

/** The visitor's device id: a random id in a signed cookie (no account needed) */
export async function deviceId(req: Request, env: Env) {
  return unsign(sessionSecret(env), getCookie(req, "sw_vid"));
}
export async function newDeviceCookie(req: Request, env: Env) {
  const id = randomId(16);
  return { id, cookie: setCookie("sw_vid", await sign(sessionSecret(env), id), { maxAge: 400 * 24 * 3600, secure: isSecure(req) }) };
}

// ── bot check (Cloudflare Turnstile) ──
export async function verifyTurnstile(env: Env, token: string | null | undefined, req: Request): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) return true; // local dev without keys
  if (!token) return false;
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  const ip = req.headers.get("CF-Connecting-IP");
  if (ip) form.append("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const body = (await res.json()) as { success?: boolean };
    return !!body.success;
  } catch {
    return false;
  }
}

// ── Pacific time ──
/** Minutes Pacific time is behind UTC at this instant (480 in winter, 420 in summer) */
function pacificOffsetMinutes(at: number) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(at));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return Math.round((at - asUtc) / 60000);
}
/** Midnight Pacific at the start of a calendar date ("2026-12-14") as UTC ms */
export function pacificMidnight(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, 8);
  const off = pacificOffsetMinutes(guess);
  const at = Date.UTC(y, m - 1, d) + off * 60000;
  return at + (pacificOffsetMinutes(at) - off) * 60000; // DST change on that day
}
/** The Pacific calendar date of an instant, "2026-12-14" */
export function pacificDate(at: number) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}
export function nextMonday(from = Date.now()) {
  const today = pacificDate(from);
  const [y, m, d] = today.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  const add = ((8 - dow) % 7) || 7;
  return new Date(Date.UTC(y, m - 1, d + add)).toISOString().slice(0, 10);
}
export const fmtDate = (at: number, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) =>
  new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...opts }).format(new Date(at));
export const fmtDateTime = (at: number) =>
  new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(at));

// ── validation ──
export function cleanHandle(v: unknown) {
  const s = String(v ?? "").trim().replace(/^@+/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/\/.*$/, "").toLowerCase();
  return /^[a-z0-9._]{1,30}$/.test(s) && !/^\.|\.$|\.\./.test(s) ? s : null;
}
export function cleanUsername(v: unknown) {
  const s = String(v ?? "").trim().replace(/\s+/g, " ");
  return /^[\p{L}\p{N} ._'-]{2,24}$/u.test(s) ? s : null;
}
export function cleanText(v: unknown, max: number) {
  return String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
