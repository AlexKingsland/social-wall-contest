import { approvedPosts, getWeekBySlug, recountVotes, toWallItem, votedIds, weekState } from "./data";
import {
  cleanHandle,
  cleanText,
  cleanUsername,
  deviceId,
  ipHash,
  json,
  newDeviceCookie,
  randomId,
  verifyTurnstile,
  type Env,
} from "./lib";

/** Most votes one network (IP) can give a single post — households share an IP, bots share many */
export const VOTES_PER_NETWORK_PER_POST = 3;
/** Entries one network can make in a week (dorms, offices) */
export const ENTRIES_PER_NETWORK_PER_WEEK = 3;
const MAX_FULL_BYTES = 8 * 1024 * 1024;
const MAX_THUMB_BYTES = 1024 * 1024;

/** GET /api/weeks/:slug/posts — the wall's data */
export async function wallData(req: Request, env: Env, slug: string) {
  const week = await getWeekBySlug(env, slug);
  if (!week) return json({ error: "Not found" }, 404);
  const [posts, voter] = await Promise.all([approvedPosts(env, week.id), deviceId(req, env)]);
  const mine = await votedIds(env, week.id, voter);
  // Shuffle-free order: the wall places posts itself; leaderboard order comes from votes
  return json({
    wall: { id: week.slug, contentWord: "photo", spotsLeft: null, offer: null },
    week: { slug: week.slug, state: weekState(week) },
    items: posts.map((p) => toWallItem(p, mine.has(p.id), week.winner_post_id)),
  });
}

function sniffImage(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
  return null;
}

/** POST /api/weeks/:slug/entries — multipart: photo, thumb, username, handle, caption, width, height, agree, token */
export async function createEntry(req: Request, env: Env, slug: string) {
  const week = await getWeekBySlug(env, slug);
  if (!week) return json({ error: "This contest doesn't exist." }, 404);
  const state = weekState(week);
  if (state !== "open") return json({ error: state === "upcoming" ? "This week's contest hasn't started yet." : "This week's contest has closed." }, 409);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: "Upload failed. Please try again." }, 400);
  }
  if (!(await verifyTurnstile(env, form.get("token") as string | null, req))) return json({ error: "Please complete the bot check and try again." }, 403);

  const username = cleanUsername(form.get("username"));
  if (!username) return json({ error: "Pick a username: 2 to 24 letters or numbers.", field: "username" }, 400);
  const handle = cleanHandle(form.get("handle"));
  if (!handle) return json({ error: "Enter your Instagram handle, like @yourname.", field: "handle" }, 400);
  if (form.get("agree") !== "yes") return json({ error: "Please agree to the rules to enter.", field: "agree" }, 400);
  const caption = cleanText(form.get("caption"), 140);
  const width = Math.round(Number(form.get("width")) || 0) || null;
  const height = Math.round(Number(form.get("height")) || 0) || null;

  const photo = form.get("photo");
  const thumb = form.get("thumb");
  if (!(photo instanceof File) || !(thumb instanceof File)) return json({ error: "Choose a photo to upload.", field: "photo" }, 400);
  if (photo.size > MAX_FULL_BYTES || thumb.size > MAX_THUMB_BYTES) return json({ error: "That photo is too large. Try a smaller one.", field: "photo" }, 413);
  const photoBytes = new Uint8Array(await photo.arrayBuffer());
  const thumbBytes = new Uint8Array(await thumb.arrayBuffer());
  const type = sniffImage(photoBytes);
  if (!type || !sniffImage(thumbBytes)) return json({ error: "That file isn't a photo we can use (JPG, PNG or WebP).", field: "photo" }, 415);

  // One entry per person per week: by device and by Instagram handle
  let device = await deviceId(req, env);
  let setCookie: string | undefined;
  if (!device) {
    const fresh = await newDeviceCookie(req, env);
    device = fresh.id;
    setCookie = fresh.cookie;
  }
  const ip = await ipHash(req, env);
  const dup = await env.DB.prepare("SELECT ig_handle, device_id FROM posts WHERE week_id = ? AND (ig_handle = ? OR device_id = ?) LIMIT 1").bind(week.id, handle, device).first<{ ig_handle: string; device_id: string }>();
  if (dup) {
    return json({ error: dup.ig_handle === handle ? `@${handle} already entered this week. One photo per person per week.` : "You've already entered this week. One photo per person per week." }, 409);
  }
  const fromNetwork = await env.DB.prepare("SELECT COUNT(*) AS n FROM posts WHERE week_id = ? AND ip_hash = ?").bind(week.id, ip).first<{ n: number }>();
  if ((fromNetwork?.n ?? 0) >= ENTRIES_PER_NETWORK_PER_WEEK) return json({ error: "Too many entries from this network this week." }, 429);

  const id = randomId(12);
  const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  const imageKey = `w/${week.slug}/${id}.${ext}`;
  const thumbKey = `w/${week.slug}/${id}_t.${sniffImage(thumbBytes) === "image/png" ? "png" : "jpg"}`;
  const meta = { cacheControl: "public, max-age=31536000, immutable" };
  await Promise.all([
    env.MEDIA.put(imageKey, photoBytes, { httpMetadata: { contentType: type, ...meta } }),
    env.MEDIA.put(thumbKey, thumbBytes, { httpMetadata: { contentType: sniffImage(thumbBytes)!, ...meta } }),
  ]);
  const status = env.MODERATION === "auto" ? "approved" : "pending";
  try {
    await env.DB.prepare(
      `INSERT INTO posts (public_id, week_id, username, ig_handle, caption, image_key, thumb_key, width, height, status, device_id, ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, week.id, username, handle, caption, imageKey, thumbKey, width, height, status, device, ip, Date.now())
      .run();
  } catch (e) {
    // Lost a race with the same person's second tab
    await Promise.all([env.MEDIA.delete(imageKey), env.MEDIA.delete(thumbKey)]);
    return json({ error: "You've already entered this week. One photo per person per week." }, 409);
  }
  return json({ ok: true, id, status }, 201, setCookie ? { "Set-Cookie": setCookie } : {});
}

/** POST /api/weeks/:slug/vote — {postId, vote: true|false, token?} */
export async function vote(req: Request, env: Env, slug: string) {
  const week = await getWeekBySlug(env, slug);
  if (!week) return json({ error: "Not found" }, 404);
  if (weekState(week) !== "open") return json({ error: "Voting for this week has closed." }, 409);
  const body = (await req.json().catch(() => null)) as { postId?: string; vote?: boolean; token?: string } | null;
  if (!body?.postId) return json({ error: "Missing post." }, 400);
  const post = await env.DB.prepare("SELECT id, status FROM posts WHERE public_id = ? AND week_id = ?").bind(body.postId, week.id).first<{ id: number; status: string }>();
  if (!post || post.status !== "approved") return json({ error: "That post isn't on the wall." }, 404);

  // First vote from a device: one bot check, then a signed device cookie covers later votes
  let voter = await deviceId(req, env);
  let setCookie: string | undefined;
  if (!voter) {
    if (!body.token && env.TURNSTILE_SECRET) return json({ error: "Bot check needed.", needToken: true }, 428);
    if (!(await verifyTurnstile(env, body.token, req))) return json({ error: "The bot check failed. Please try again." }, 403);
    const fresh = await newDeviceCookie(req, env);
    voter = fresh.id;
    setCookie = fresh.cookie;
  }
  const headers: Record<string, string> = setCookie ? { "Set-Cookie": setCookie } : {};
  const ip = await ipHash(req, env);

  if (body.vote === false) {
    await env.DB.prepare("DELETE FROM votes WHERE post_id = ? AND voter_id = ?").bind(post.id, voter).run();
    return json({ votes: await recountVotes(env, post.id), voted: false }, 200, headers);
  }
  const already = await env.DB.prepare("SELECT 1 FROM votes WHERE post_id = ? AND voter_id = ?").bind(post.id, voter).first();
  if (!already) {
    const sameNetwork = await env.DB.prepare("SELECT COUNT(*) AS n FROM votes WHERE post_id = ? AND ip_hash = ?").bind(post.id, ip).first<{ n: number }>();
    if ((sameNetwork?.n ?? 0) >= VOTES_PER_NETWORK_PER_POST) {
      return json({ error: "This post already has the most votes we count from one network." }, 429, headers);
    }
    await env.DB.prepare("INSERT OR IGNORE INTO votes (post_id, voter_id, ip_hash, created_at) VALUES (?, ?, ?, ?)").bind(post.id, voter, ip, Date.now()).run();
  }
  return json({ votes: await recountVotes(env, post.id), voted: true }, 200, headers);
}

const REASONS = new Set(["my_content", "copyright", "inappropriate", "other"]);
/** POST /api/report — {submissionId|postId, reason, details} */
export async function report(req: Request, env: Env) {
  const body = (await req.json().catch(() => null)) as { submissionId?: string; postId?: string; reason?: string; details?: string; email?: string } | null;
  const publicId = body?.postId || body?.submissionId;
  if (!publicId || !body?.reason || !REASONS.has(body.reason)) return json({ error: "Choose a reason." }, 400);
  const post = await env.DB.prepare("SELECT id FROM posts WHERE public_id = ?").bind(publicId).first<{ id: number }>();
  if (!post) return json({ error: "That post isn't on the wall." }, 404);
  const ip = await ipHash(req, env);
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE ip_hash = ? AND created_at > ?").bind(ip, Date.now() - 3600_000).first<{ n: number }>();
  if ((recent?.n ?? 0) >= 10) return json({ error: "Too many reports. Please try again later." }, 429);
  const details = cleanText([body.details, body.email ? `Reply to: ${body.email}` : ""].filter(Boolean).join(" · "), 1200);
  await env.DB.prepare("INSERT INTO reports (post_id, reason, details, ip_hash, created_at) VALUES (?, ?, ?, ?, ?)").bind(post.id, body.reason, details, ip, Date.now()).run();
  return json({ ok: true });
}

/** GET /media/<key> — photos from R2, cached at the edge */
export async function media(req: Request, env: Env, key: string, ctx: ExecutionContext) {
  if (!/^w\/[a-z0-9-]+\/[a-z0-9]+(_t)?\.(jpg|png|webp)$/.test(key)) return new Response("Not found", { status: 404 });
  const cache = caches.default;
  const cached = await cache.match(req);
  if (cached) return cached;
  const obj = await env.MEDIA.get(key);
  if (!obj) return new Response("Not found", { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("ETag", obj.httpEtag);
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  headers.set("Access-Control-Allow-Origin", "*"); // WebGL textures need CORS-clean images
  headers.set("X-Content-Type-Options", "nosniff");
  const res = new Response(obj.body, { headers });
  ctx.waitUntil(cache.put(req, res.clone()));
  return res;
}
