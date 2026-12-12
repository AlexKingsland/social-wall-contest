import { allWeeks, getWeek, mediaUrl, recountVotes, weekState, type Post, type Week } from "./data";
import {
  cleanText,
  fmtDate,
  fmtDateTime,
  getCookie,
  html,
  htmlResponse,
  isSecure,
  nextMonday,
  pacificDate,
  pacificMidnight,
  raw,
  redirect,
  sessionSecret,
  setCookie,
  sign,
  timingSafeEqual,
  unsign,
  type Env,
  type Raw,
} from "./lib";

const SESSION_HOURS = 24 * 14;

async function isAdmin(req: Request, env: Env) {
  const v = await unsign(sessionSecret(env), getCookie(req, "sw_admin"));
  return !!v && Number(v) > Date.now();
}

function page(env: Env, title: string, body: Raw) {
  return htmlResponse(html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title} · Admin</title><link rel="icon" href="/favicon-32.png" type="image/png"><link rel="stylesheet" href="/site.css?v=2"></head>
<body class="admin"><header class="top"><a class="brand" href="/admin"><span class="brand__mark" aria-hidden="true"></span>${env.SITE_NAME || "Social Wall"} admin</a>
<nav class="nav"><a href="/admin">Weeks</a><a href="/admin/reports">Reports</a><a href="/wall" target="_blank">View site</a>
<form method="post" action="/admin/logout" class="inline"><button class="link" type="submit">Log out</button></form></nav></header>
<main class="admin__main">${body}</main></body></html>`);
}

function loginPage(env: Env, error = "") {
  return htmlResponse(html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Admin login</title><link rel="icon" href="/favicon-32.png" type="image/png"><link rel="stylesheet" href="/site.css?v=2"></head>
<body class="admin"><main class="login"><h1>${env.SITE_NAME || "Social Wall"} admin</h1>
${env.ADMIN_PASSWORD ? "" : html`<p class="form__error">ADMIN_PASSWORD isn't set, so admin is locked. Set it with: npx wrangler secret put ADMIN_PASSWORD</p>`}
<form method="post" action="/admin/login" class="form"><label class="field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required autofocus></label>
${error ? html`<p class="form__error">${error}</p>` : ""}<button class="btn btn--dark btn--block" type="submit">Log in</button></form></main></body></html>`, error ? 401 : 200);
}

/** Admin forms must come from this site (stops other sites from posting with the admin's cookie) */
function sameOrigin(req: Request) {
  const origin = req.headers.get("Origin");
  if (!origin) return req.headers.get("Sec-Fetch-Site") !== "cross-site";
  return origin === new URL(req.url).origin;
}

export async function handleAdmin(req: Request, env: Env, path: string): Promise<Response> {
  const method = req.method;
  if (method === "POST" && !sameOrigin(req)) return new Response("Forbidden", { status: 403 });

  if (path === "/admin/login") {
    if (method === "GET") return loginPage(env);
    const form = await req.formData();
    const pw = String(form.get("password") || "");
    if (!env.ADMIN_PASSWORD || !timingSafeEqual(pw, env.ADMIN_PASSWORD)) {
      await new Promise((r) => setTimeout(r, 600));
      return loginPage(env, "Wrong password.");
    }
    const value = await sign(sessionSecret(env), String(Date.now() + SESSION_HOURS * 3600_000));
    return redirect("/admin", { "Set-Cookie": setCookie("sw_admin", value, { maxAge: SESSION_HOURS * 3600, sameSite: "Strict", path: "/", secure: isSecure(req) }) });
  }
  if (!(await isAdmin(req, env))) return method === "GET" ? redirect("/admin/login") : new Response("Unauthorized", { status: 401 });
  if (path === "/admin/logout" && method === "POST") return redirect("/admin/login", { "Set-Cookie": setCookie("sw_admin", "", { maxAge: 0, path: "/", secure: isSecure(req) }) });

  if (path === "/admin" && method === "GET") return dashboard(env);
  if (path === "/admin/weeks" && method === "POST") return saveWeek(req, env, null);
  if (path === "/admin/reports" && method === "GET") return reportsPage(env);
  let m = path.match(/^\/admin\/weeks\/(\d+)$/);
  if (m && method === "GET") return weekPage(req, env, Number(m[1]));
  if (m && method === "POST") return saveWeek(req, env, Number(m[1]));
  if ((m = path.match(/^\/admin\/weeks\/(\d+)\/(winner|paid|approve-all)$/)) && method === "POST") return weekAction(req, env, Number(m[1]), m[2]);
  if ((m = path.match(/^\/admin\/posts\/(\d+)\/(approve|hide|pending|delete)$/)) && method === "POST") return postAction(req, env, Number(m[1]), m[2]);
  if ((m = path.match(/^\/admin\/posts\/(\d+)\/votes$/))) return method === "GET" ? votesPage(env, Number(m[1])) : voidVotes(req, env, Number(m[1]));
  if ((m = path.match(/^\/admin\/reports\/(\d+)\/resolve$/)) && method === "POST") {
    await env.DB.prepare("UPDATE reports SET resolved = 1 WHERE id = ?").bind(Number(m[1])).run();
    return redirect("/admin/reports");
  }
  return new Response("Not found", { status: 404 });
}

// ── dashboard ──
async function dashboard(env: Env) {
  const weeks = await allWeeks(env);
  const counts = await env.DB.prepare(
    "SELECT week_id, SUM(status='pending') AS pending, SUM(status='approved') AS approved, SUM(status='hidden') AS hidden, SUM(votes) AS votes FROM posts GROUP BY week_id",
  ).all<{ week_id: number; pending: number; approved: number; hidden: number; votes: number }>();
  const byWeek = new Map(counts.results.map((c) => [c.week_id, c]));
  const openReports = (await env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE resolved = 0").first<{ n: number }>())?.n ?? 0;
  const lastEnd = weeks[0] ? weeks[0].ends_at : 0;
  const defaultStart = lastEnd > Date.now() ? pacificDate(lastEnd) : nextMonday();
  const nextNumber = (weeks[0]?.number ?? 0) + 1;

  return page(
    env,
    "Weeks",
    html`
${openReports ? html`<p class="notice"><a href="/admin/reports">${openReports} open report${openReports === 1 ? "" : "s"}</a> to look at.</p>` : ""}
<h1>Weeks</h1>
<table class="table">
  <thead><tr><th>Week</th><th>Dates (PT)</th><th>State</th><th>Waiting</th><th>On wall</th><th>Votes</th><th>Winner</th></tr></thead>
  <tbody>
  ${weeks.map((w) => {
    const c = byWeek.get(w.id);
    const st = weekState(w);
    return html`<tr>
      <td><a href="/admin/weeks/${w.id}"><b>Week ${w.number}</b> · ${w.title}</a></td>
      <td>${fmtDate(w.starts_at)} – ${fmtDate(w.ends_at - 1)}</td>
      <td><span class="pill pill--${st}">${st}</span></td>
      <td>${c?.pending ? html`<b>${c.pending}</b>` : 0}</td><td>${c?.approved ?? 0}</td><td>${c?.votes ?? 0}</td>
      <td>${w.winner_post_id ? (w.winner_paid ? "Paid" : html`<b>Not paid</b>`) : st === "closed" && c?.approved ? html`<b>Pick one</b>` : "–"}</td>
    </tr>`;
  })}
  ${weeks.length ? "" : html`<tr><td colspan="7" class="muted">No weeks yet. Create the first one below.</td></tr>`}
  </tbody>
</table>

<h2>New week</h2>
${weekForm({ number: nextNumber, title: "", description: "", prize: "", start: defaultStart }, "/admin/weeks", "Create week")}`,
  );
}

function weekForm(v: { number: number; title: string; description: string; prize: string; start: string }, action: string, label: string) {
  return html`<form method="post" action="${action}" class="form form--grid">
  <label class="field"><span>Week number</span><input type="number" name="number" min="1" value="${v.number}" required></label>
  <label class="field"><span>Starts (Monday, 12:00am PT)</span><input type="date" name="start" value="${v.start}" required></label>
  <label class="field field--wide"><span>Theme / title</span><input name="title" maxlength="80" value="${v.title}" required placeholder="Golden hour"></label>
  <label class="field field--wide"><span>Description <em>(optional)</em></span><input name="description" maxlength="200" value="${v.description}" placeholder="Your best shot of the hour before sunset."></label>
  <label class="field"><span>Prize</span><input name="prize" maxlength="40" value="${v.prize}" placeholder="$50"></label>
  <div class="field field--end"><button class="btn btn--dark" type="submit">${label}</button></div>
  <p class="muted small field--wide">Runs 7 days: Monday 12:00am to Sunday 11:59pm Pacific.</p>
</form>`;
}

async function saveWeek(req: Request, env: Env, id: number | null) {
  const form = await req.formData();
  const number = Math.max(1, Math.round(Number(form.get("number")) || 0));
  const title = cleanText(form.get("title"), 80);
  const description = cleanText(form.get("description"), 200);
  const prize = cleanText(form.get("prize"), 40);
  const start = String(form.get("start") || "");
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return new Response("Title and start date are required.", { status: 400 });
  const startsAt = pacificMidnight(start);
  const [y, m, d] = start.split("-").map(Number);
  const endsAt = pacificMidnight(new Date(Date.UTC(y, m - 1, d + 7)).toISOString().slice(0, 10));
  const overlap = await env.DB.prepare("SELECT id FROM weeks WHERE starts_at < ? AND ends_at > ? AND id != ?").bind(endsAt, startsAt, id ?? -1).first();
  if (overlap) return new Response("Those dates overlap another week.", { status: 409 });
  try {
    if (id == null) {
      const res = await env.DB.prepare("INSERT INTO weeks (slug, number, title, description, prize, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(`week-${number}`, number, title, description, prize, startsAt, endsAt, Date.now())
        .run();
      return redirect(`/admin/weeks/${res.meta.last_row_id}`);
    }
    // The slug (and so the week's URL and photo paths) stays fixed once created
    await env.DB.prepare("UPDATE weeks SET title = ?, description = ?, prize = ?, starts_at = ?, ends_at = ? WHERE id = ?").bind(title, description, prize, startsAt, endsAt, id).run();
  } catch {
    return new Response(`Week ${number} already exists.`, { status: 409 });
  }
  return redirect(`/admin/weeks/${id}`);
}

// ── one week ──
async function weekPage(req: Request, env: Env, id: number) {
  const week = await getWeek(env, id);
  if (!week) return new Response("Not found", { status: 404 });
  const url = new URL(req.url);
  const status = url.searchParams.get("status") || "pending";
  const sort = url.searchParams.get("sort") || (status === "pending" ? "oldest" : "votes");
  const q = (url.searchParams.get("q") || "").trim().toLowerCase().replace(/^@/, "");
  const order = sort === "newest" ? "p.created_at DESC" : sort === "oldest" ? "p.created_at ASC" : "p.votes DESC, p.created_at ASC";
  const where = ["p.week_id = ?"];
  const params: unknown[] = [id];
  if (status !== "all") {
    where.push("p.status = ?");
    params.push(status);
  }
  if (q) {
    where.push("(LOWER(p.username) LIKE ? OR p.ig_handle LIKE ?)");
    params.push(`%${q}%`, `%${q}%`);
  }
  const posts = (
    await env.DB.prepare(
      `SELECT p.*, (SELECT MAX(n) FROM (SELECT COUNT(*) AS n FROM votes v WHERE v.post_id = p.id GROUP BY v.ip_hash)) AS top_network,
              (SELECT COUNT(*) FROM reports r WHERE r.post_id = p.id AND r.resolved = 0) AS open_reports
         FROM posts p WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT 300`,
    )
      .bind(...params)
      .all<Post & { top_network: number | null; open_reports: number }>()
  ).results;
  const tally = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM posts WHERE week_id = ? GROUP BY status").bind(id).all<{ status: string; n: number }>();
  const n = (s: string) => tally.results.find((t) => t.status === s)?.n ?? 0;
  const top = (await env.DB.prepare("SELECT * FROM posts WHERE week_id = ? AND status = 'approved' ORDER BY votes DESC, created_at ASC LIMIT 5").bind(id).all<Post>()).results;
  const state = weekState(week);
  const back = `/admin/weeks/${id}?${url.searchParams.toString()}`;
  const tab = (s: string, label: string, count?: number) =>
    html`<a class="tab${status === s ? " tab--on" : ""}" href="?status=${s}&sort=${sort}${q ? `&q=${encodeURIComponent(q)}` : ""}">${label}${count != null ? html` <span>${count}</span>` : ""}</a>`;

  return page(
    env,
    `Week ${week.number}`,
    html`
<a class="back" href="/admin">← All weeks</a>
<div class="admin__head">
  <h1>Week ${week.number}: ${week.title} <span class="pill pill--${state}">${state}</span></h1>
  <p class="muted">${fmtDateTime(week.starts_at)} → ${fmtDateTime(week.ends_at - 60_000)} · <a href="/wall/${week.slug}" target="_blank">/wall/${week.slug}</a></p>
</div>

<section class="panel">
  <h2>Winner</h2>
  ${
    week.winner_post_id
      ? (() => {
          const w = top.find((p) => p.id === week.winner_post_id);
          return html`<p>Confirmed: <b>${w?.username ?? "post " + week.winner_post_id}</b> ${w ? html`(@${w.ig_handle}, ${w.votes} votes)` : ""}.
            They claim it by DMing you from <b>@${w?.ig_handle ?? "?"}</b>.</p>
            <form method="post" action="/admin/weeks/${id}/paid" class="inline"><input type="hidden" name="paid" value="${week.winner_paid ? "0" : "1"}">
            <button class="btn ${week.winner_paid ? "btn--light" : "btn--dark"}" type="submit">${week.winner_paid ? "Paid ✓ (undo)" : "Mark prize paid"}</button></form>
            <form method="post" action="/admin/weeks/${id}/winner" class="inline"><input type="hidden" name="post" value=""><button class="link" type="submit">Clear winner</button></form>`;
        })()
      : top.length
        ? html`<p class="muted">${state === "closed" ? "Voting has closed. Confirm the winner:" : "Current top photos (confirm once the week closes):"}</p>
          <ol class="topfive">${top.map(
            (p, i) => html`<li><img src="${mediaUrl(p.thumb_key)}" alt="" width="56" height="56"><span><b>${p.username}</b> @${p.ig_handle} · <b>${p.votes}</b> votes · <a href="/admin/posts/${p.id}/votes">check votes</a></span>
              <form method="post" action="/admin/weeks/${id}/winner" class="inline"><input type="hidden" name="post" value="${p.id}"><button class="btn ${i === 0 ? "btn--dark" : "btn--light"} btn--sm" type="submit" ${state !== "closed" ? raw("disabled") : ""}>Confirm winner</button></form></li>`,
          )}</ol>`
        : html`<p class="muted">No approved photos yet.</p>`
  }
</section>

<section class="panel">
  <div class="tabs">${tab("pending", "Waiting", n("pending"))}${tab("approved", "On the wall", n("approved"))}${tab("hidden", "Hidden", n("hidden"))}${tab("all", "All")}</div>
  <form class="filters" method="get">
    <input type="hidden" name="status" value="${status}">
    <input name="q" value="${q}" placeholder="Search username or @handle">
    <select name="sort">
      <option value="votes" ${sort === "votes" ? raw("selected") : ""}>Most votes</option>
      <option value="newest" ${sort === "newest" ? raw("selected") : ""}>Newest</option>
      <option value="oldest" ${sort === "oldest" ? raw("selected") : ""}>Oldest</option>
    </select>
    <button class="btn btn--light btn--sm" type="submit">Apply</button>
  </form>
  ${status === "pending" && posts.length > 1 ? html`<form method="post" action="/admin/weeks/${id}/approve-all" class="inline"><button class="btn btn--light btn--sm" type="submit">Approve all ${posts.length} waiting</button></form>` : ""}
  <div class="grid">
    ${posts.map((p) => {
      const suspicious = p.votes >= 5 && (p.top_network ?? 0) / p.votes > 0.4;
      return html`<article class="card${p.id === week.winner_post_id ? " card--winner" : ""}">
        <a href="${mediaUrl(p.image_key)}" target="_blank"><img src="${mediaUrl(p.thumb_key)}" alt="" loading="lazy"></a>
        <div class="card__body">
          <b>${p.username}</b> <a href="https://instagram.com/${p.ig_handle}" target="_blank" rel="noopener">@${p.ig_handle}</a>
          ${p.caption ? html`<p class="card__caption">“${p.caption}”</p>` : ""}
          <p class="muted small">${fmtDateTime(p.created_at)} · <a href="/admin/posts/${p.id}/votes">${p.votes} votes</a>
            ${suspicious ? html` · <span class="warn">⚠ many votes from one network</span>` : ""}
            ${p.open_reports ? html` · <span class="warn">⚑ ${p.open_reports} report${p.open_reports === 1 ? "" : "s"}</span>` : ""}</p>
          <div class="card__actions">
            ${p.status !== "approved" ? html`<form method="post" action="/admin/posts/${p.id}/approve"><input type="hidden" name="back" value="${back}"><button class="btn btn--dark btn--sm">Approve</button></form>` : ""}
            ${p.status !== "hidden" ? html`<form method="post" action="/admin/posts/${p.id}/hide"><input type="hidden" name="back" value="${back}"><button class="btn btn--light btn--sm">Hide</button></form>` : ""}
            <form method="post" action="/admin/posts/${p.id}/delete" onsubmit="return confirm('Delete this photo for good?')"><input type="hidden" name="back" value="${back}"><button class="link danger">Delete</button></form>
          </div>
        </div>
      </article>`;
    })}
  </div>
  ${posts.length ? "" : html`<p class="muted">Nothing here.</p>`}
</section>

<section class="panel">
  <h2>Week settings</h2>
  ${weekForm({ number: week.number, title: week.title, description: week.description, prize: week.prize, start: pacificDate(week.starts_at) }, `/admin/weeks/${id}`, "Save")}
</section>`,
  );
}

async function weekAction(req: Request, env: Env, id: number, action: string) {
  const form = await req.formData();
  if (action === "winner") {
    const postId = Number(form.get("post")) || null;
    if (postId) {
      const week = await getWeek(env, id);
      if (!week || weekState(week) !== "closed") return new Response("You can confirm a winner once the week has closed.", { status: 409 });
      const ok = await env.DB.prepare("SELECT 1 FROM posts WHERE id = ? AND week_id = ? AND status = 'approved'").bind(postId, id).first();
      if (!ok) return new Response("That photo isn't on this week's wall.", { status: 400 });
    }
    await env.DB.prepare("UPDATE weeks SET winner_post_id = ?, winner_paid = 0 WHERE id = ?").bind(postId, id).run();
  } else if (action === "paid") {
    await env.DB.prepare("UPDATE weeks SET winner_paid = ? WHERE id = ?").bind(form.get("paid") === "1" ? 1 : 0, id).run();
  } else if (action === "approve-all") {
    await env.DB.prepare("UPDATE posts SET status = 'approved', reviewed_at = ? WHERE week_id = ? AND status = 'pending'").bind(Date.now(), id).run();
  }
  return redirect(`/admin/weeks/${id}`);
}

async function postAction(req: Request, env: Env, id: number, action: string) {
  const form = await req.formData();
  const back = String(form.get("back") || "/admin");
  const safeBack = back.startsWith("/admin") ? back : "/admin";
  const post = await env.DB.prepare("SELECT * FROM posts WHERE id = ?").bind(id).first<Post>();
  if (!post) return redirect(safeBack);
  if (action === "delete") {
    await env.DB.batch([
      env.DB.prepare("UPDATE weeks SET winner_post_id = NULL WHERE winner_post_id = ?").bind(id),
      env.DB.prepare("DELETE FROM votes WHERE post_id = ?").bind(id),
      env.DB.prepare("DELETE FROM reports WHERE post_id = ?").bind(id),
      env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(id),
    ]);
    await Promise.all([env.MEDIA.delete(post.image_key), env.MEDIA.delete(post.thumb_key)]);
  } else {
    const status = action === "approve" ? "approved" : action === "hide" ? "hidden" : "pending";
    await env.DB.prepare("UPDATE posts SET status = ?, reviewed_at = ? WHERE id = ?").bind(status, Date.now(), id).run();
  }
  return redirect(safeBack);
}

// ── vote audit ──
async function votesPage(env: Env, id: number) {
  const post = await env.DB.prepare("SELECT * FROM posts WHERE id = ?").bind(id).first<Post>();
  if (!post) return new Response("Not found", { status: 404 });
  const groups = (
    await env.DB.prepare("SELECT ip_hash, COUNT(*) AS n, MIN(created_at) AS first, MAX(created_at) AS last FROM votes WHERE post_id = ? GROUP BY ip_hash ORDER BY n DESC").bind(id).all<{ ip_hash: string; n: number; first: number; last: number }>()
  ).results;
  const fast = (await env.DB.prepare("SELECT COUNT(*) AS n FROM votes WHERE post_id = ? AND created_at > ?").bind(id, Date.now() - 3600_000).first<{ n: number }>())?.n ?? 0;
  return page(
    env,
    "Votes",
    html`<a class="back" href="/admin/weeks/${post.week_id}?status=approved">← Week</a>
<h1>Votes for ${post.username} (@${post.ig_handle})</h1>
<p><b>${post.votes}</b> votes from <b>${groups.length}</b> networks · ${fast} in the last hour.
${post.ip_hash && groups.some((g) => g.ip_hash === post.ip_hash) ? html` <span class="warn">Includes votes from the network the photo was uploaded from.</span>` : ""}</p>
<p class="muted small">Each row is one network (a hashed IP). A household or office can share one; up to 3 votes per network count. Lots of networks voting in a burst can also mean bought votes.</p>
<table class="table"><thead><tr><th>Network</th><th>Votes</th><th>First</th><th>Last</th><th></th></tr></thead><tbody>
${groups.map(
  (g) => html`<tr><td><code>${g.ip_hash.slice(0, 8)}</code>${g.ip_hash === post.ip_hash ? " (uploader)" : ""}</td><td>${g.n}</td><td>${fmtDateTime(g.first)}</td><td>${fmtDateTime(g.last)}</td>
  <td><form method="post" action="/admin/posts/${id}/votes" class="inline" onsubmit="return confirm('Remove these votes?')"><input type="hidden" name="ip" value="${g.ip_hash}"><button class="link danger">Remove</button></form></td></tr>`,
)}
</tbody></table>`,
  );
}

async function voidVotes(req: Request, env: Env, id: number) {
  const form = await req.formData();
  const ip = String(form.get("ip") || "");
  if (ip) await env.DB.prepare("DELETE FROM votes WHERE post_id = ? AND ip_hash = ?").bind(id, ip).run();
  await recountVotes(env, id);
  return redirect(`/admin/posts/${id}/votes`);
}

// ── reports ──
async function reportsPage(env: Env) {
  const rows = (
    await env.DB.prepare(
      `SELECT r.*, p.username, p.ig_handle, p.thumb_key, p.status AS post_status, p.week_id FROM reports r JOIN posts p ON p.id = r.post_id
        WHERE r.resolved = 0 ORDER BY r.created_at DESC LIMIT 200`,
    ).all<Record<string, any>>()
  ).results;
  const reasons: Record<string, string> = { my_content: "It's me / my photo without permission", copyright: "Someone else's work", inappropriate: "Offensive or inappropriate", other: "Something else" };
  return page(
    env,
    "Reports",
    html`<h1>Reports</h1>
${rows.length ? "" : html`<p class="muted">No open reports.</p>`}
<div class="grid">${rows.map(
      (r) => html`<article class="card"><img src="${mediaUrl(r.thumb_key)}" alt="" loading="lazy"><div class="card__body">
  <b>${reasons[r.reason] ?? r.reason}</b>${r.details ? html`<p class="card__caption">${r.details}</p>` : ""}
  <p class="muted small">${r.username} @${r.ig_handle} · ${r.post_status} · ${fmtDateTime(r.created_at)}</p>
  <div class="card__actions">
    ${r.post_status !== "hidden" ? html`<form method="post" action="/admin/posts/${r.post_id}/hide"><input type="hidden" name="back" value="/admin/reports"><button class="btn btn--dark btn--sm">Hide photo</button></form>` : ""}
    <form method="post" action="/admin/reports/${r.id}/resolve"><button class="btn btn--light btn--sm">Dismiss</button></form>
    <a class="link" href="/admin/weeks/${r.week_id}?status=all">Open week</a>
  </div></div></article>`,
    )}</div>`,
  );
}

