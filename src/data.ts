import type { Env } from "./lib";

export type Week = {
  id: number;
  slug: string;
  number: number;
  title: string;
  description: string;
  prize: string;
  starts_at: number;
  ends_at: number;
  winner_post_id: number | null;
  winner_paid: number;
  created_at: number;
};

export type Post = {
  id: number;
  public_id: string;
  week_id: number;
  username: string;
  ig_handle: string;
  caption: string;
  image_key: string;
  thumb_key: string;
  width: number | null;
  height: number | null;
  status: "pending" | "approved" | "hidden";
  votes: number;
  device_id: string;
  ip_hash: string;
  created_at: number;
  reviewed_at: number | null;
};

export type WeekState = "upcoming" | "open" | "closed";
export const weekState = (w: Week, now = Date.now()): WeekState => (now < w.starts_at ? "upcoming" : now < w.ends_at ? "open" : "closed");

export const getWeekBySlug = (env: Env, slug: string) => env.DB.prepare("SELECT * FROM weeks WHERE slug = ?").bind(slug).first<Week>();
export const getWeek = (env: Env, id: number) => env.DB.prepare("SELECT * FROM weeks WHERE id = ?").bind(id).first<Week>();
export const allWeeks = async (env: Env) => (await env.DB.prepare("SELECT * FROM weeks ORDER BY starts_at DESC").all<Week>()).results;

/** The week /wall shows: the open one; else the next one if it starts soon; else the latest finished one */
export async function currentWeek(env: Env, now = Date.now()) {
  const open = await env.DB.prepare("SELECT * FROM weeks WHERE starts_at <= ?1 AND ends_at > ?1 ORDER BY starts_at DESC LIMIT 1").bind(now).first<Week>();
  if (open) return open;
  const latest = await env.DB.prepare("SELECT * FROM weeks WHERE ends_at <= ? ORDER BY ends_at DESC LIMIT 1").bind(now).first<Week>();
  const next = await env.DB.prepare("SELECT * FROM weeks WHERE starts_at > ? ORDER BY starts_at ASC LIMIT 1").bind(now).first<Week>();
  return latest ?? next ?? null;
}
export const nextWeek = (env: Env, now = Date.now()) =>
  env.DB.prepare("SELECT * FROM weeks WHERE starts_at > ? ORDER BY starts_at ASC LIMIT 1").bind(now).first<Week>();

export async function approvedPosts(env: Env, weekId: number) {
  return (await env.DB.prepare("SELECT * FROM posts WHERE week_id = ? AND status = 'approved' ORDER BY votes DESC, created_at ASC").bind(weekId).all<Post>()).results;
}

/** Posts this device has voted for, within a week */
export async function votedIds(env: Env, weekId: number, voter: string | null) {
  if (!voter) return new Set<number>();
  const rows = await env.DB.prepare("SELECT v.post_id FROM votes v JOIN posts p ON p.id = v.post_id WHERE p.week_id = ? AND v.voter_id = ?").bind(weekId, voter).all<{ post_id: number }>();
  return new Set(rows.results.map((r) => r.post_id));
}

export async function recountVotes(env: Env, postId: number) {
  await env.DB.prepare("UPDATE posts SET votes = (SELECT COUNT(*) FROM votes WHERE post_id = ?1) WHERE id = ?1").bind(postId).run();
  return (await env.DB.prepare("SELECT votes FROM posts WHERE id = ?").bind(postId).first<{ votes: number }>())?.votes ?? 0;
}

export type Winner = Week & { post: Post | null };
/** Finished weeks with a confirmed winner, newest first */
export async function winners(env: Env, limit = 100): Promise<Winner[]> {
  const rows = await env.DB.prepare(
    `SELECT w.*, p.id AS p_id, p.public_id AS p_public_id, p.username AS p_username, p.ig_handle AS p_ig_handle, p.caption AS p_caption,
            p.image_key AS p_image_key, p.thumb_key AS p_thumb_key, p.votes AS p_votes, p.width AS p_width, p.height AS p_height
       FROM weeks w JOIN posts p ON p.id = w.winner_post_id
      ORDER BY w.starts_at DESC LIMIT ?`,
  )
    .bind(limit)
    .all<Record<string, any>>();
  return rows.results.map((r) => ({
    ...(r as Week),
    post: { id: r.p_id, public_id: r.p_public_id, username: r.p_username, ig_handle: r.p_ig_handle, caption: r.p_caption, image_key: r.p_image_key, thumb_key: r.p_thumb_key, votes: r.p_votes, width: r.p_width, height: r.p_height } as Post,
  }));
}

export const mediaUrl = (key: string) => `/media/${key}`;

/** Post shape the wall bundle reads */
export function toWallItem(p: Post, voted: boolean, winnerId: number | null) {
  return {
    id: p.public_id,
    type: "image" as const,
    src: mediaUrl(p.image_key),
    thumb: mediaUrl(p.thumb_key),
    width: p.width,
    height: p.height,
    author: p.username,
    handle: p.ig_handle,
    message: p.caption || null,
    verified: false,
    votes: p.votes,
    voted,
    winner: winnerId === p.id,
  };
}
