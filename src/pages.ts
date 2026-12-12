import { approvedPosts, currentWeek, mediaUrl, nextWeek, votedIds, weekState, winners, type Post, type Week } from "./data";
import { deviceId, fmtDate, fmtDateTime, html, htmlResponse, raw, type Env, type Raw } from "./lib";

const VERSION = "2"; // bump to bust the CSS/JS cache

export function layout(env: Env, opts: { title: string; description?: string; active?: string; body: Raw; image?: string; scripts?: Raw }) {
  const site = env.SITE_NAME || "Social Wall";
  const ig = env.INSTAGRAM_HANDLE;
  const desc = opts.description || "A weekly photo contest on a 3D wall. Upload yours, get votes, win.";
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${opts.title}</title>
<meta name="description" content="${desc}">
<meta property="og:title" content="${opts.title}">
<meta property="og:description" content="${desc}">
<meta property="og:type" content="website">
<meta property="og:image" content="${opts.image || `${env.SITE_URL || ""}/icon-512.png`}">
<meta name="theme-color" content="#f4f1ec">
<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/site.css?v=${VERSION}">
</head>
<body>
<header class="top">
  <a class="brand" href="/" aria-label="${site} home"><span class="brand__mark" aria-hidden="true"></span>${site}</a>
  <nav class="nav" aria-label="Main">
    <a href="/wall" ${opts.active === "wall" ? raw('aria-current="page"') : ""}>This week</a>
    <a href="/wall/winners" ${opts.active === "winners" ? raw('aria-current="page"') : ""}>Winners</a>
    <a href="/wall/rules" ${opts.active === "rules" ? raw('aria-current="page"') : ""}>Rules</a>
    ${ig ? html`<a class="nav__ig" href="https://instagram.com/${ig}" target="_blank" rel="noopener">@${ig}</a>` : ""}
  </nav>
</header>
<main id="main">
${opts.body}
</main>
<footer class="foot">
  <span>© ${new Date().getFullYear()} ${env.SPONSOR_NAME || site}</span>
  <a href="/wall/rules">Official rules</a>
  ${env.CONTACT_EMAIL ? html`<a href="mailto:${env.CONTACT_EMAIL}">Contact</a>` : ""}
  <span class="foot__note">Not sponsored, endorsed or run by Instagram or Meta.</span>
</footer>
${opts.scripts || ""}
</body>
</html>`;
}

// ── / ──
export async function homePage(env: Env) {
  const week = await currentWeek(env);
  const site = env.SITE_NAME || "Social Wall";
  const body = html`
<section class="soon">
  <p class="eyebrow">${site}</p>
  <h1 class="soon__title">Your customers' photos, on a wall that sells.</h1>
  <p class="soon__lead">We're building something for online stores. More coming soon.</p>
  <div class="soon__cta">
    <a class="btn btn--dark" href="/wall">${week && weekState(week) === "open" ? `Enter this week's contest` : "See the contest wall"}</a>
    ${env.INSTAGRAM_HANDLE ? html`<a class="btn btn--light" href="https://instagram.com/${env.INSTAGRAM_HANDLE}" target="_blank" rel="noopener">Follow @${env.INSTAGRAM_HANDLE}</a>` : ""}
  </div>
</section>`;
  return htmlResponse(layout(env, { title: site, body }));
}

// ── /wall and /wall/:slug ──
function countdownHtml(week: Week) {
  const state = weekState(week);
  if (state === "upcoming") return html`<p class="countdown" data-until="${week.starts_at}" data-label="Opens in">Opens ${fmtDateTime(week.starts_at)}</p>`;
  if (state === "open") return html`<p class="countdown" data-until="${week.ends_at}" data-label="Closes in">Closes ${fmtDateTime(week.ends_at - 60_000)}</p>`;
  return html`<p class="countdown countdown--done">Closed ${fmtDate(week.ends_at)}</p>`;
}

function leaderboard(week: Week, posts: Post[], voted: Set<number>, open: boolean) {
  if (!posts.length) return "";
  const top = posts.slice(0, 24);
  return html`
<section class="section" aria-labelledby="lb-title">
  <div class="section__head">
    <h2 id="lb-title">${open ? "Leaderboard" : "Final standings"}</h2>
    <p class="muted">${open ? "Tap 👍 to vote. One vote per photo." : `${posts.length} photo${posts.length === 1 ? "" : "s"} entered`}</p>
  </div>
  <ol class="board" data-week="${week.slug}">
    ${top.map(
      (p, i) => html`<li class="board__item${week.winner_post_id === p.id ? " board__item--winner" : ""}" data-post="${p.public_id}">
      <span class="board__rank">${i + 1}</span>
      <img class="board__img" src="${mediaUrl(p.thumb_key)}" alt="Photo by @${p.ig_handle}" loading="lazy" width="96" height="96">
      <span class="board__who"><b>${p.username}</b><a href="https://instagram.com/${p.ig_handle}" target="_blank" rel="noopener">@${p.ig_handle}</a></span>
      ${
        open
          ? html`<button type="button" class="vote${voted.has(p.id) ? " vote--on" : ""}" aria-pressed="${voted.has(p.id) ? "true" : "false"}" aria-label="Vote for @${p.ig_handle}"><span aria-hidden="true">👍</span><span class="vote__n">${p.votes}</span></button>`
          : html`<span class="vote vote--static"><span aria-hidden="true">👍</span><span class="vote__n">${p.votes}</span></span>`
      }
    </li>`,
    )}
  </ol>
</section>`;
}

function howItWorks(env: Env) {
  return html`
<section class="section how" id="how" aria-labelledby="how-title">
  <h2 id="how-title">How it works</h2>
  <ol class="steps">
    <li><b>Upload</b><span>Pick a username and add your Instagram handle. No account needed. One photo per person per week.</span></li>
    <li><b>Get votes</b><span>Once we approve it, your photo goes on the wall. Share the link and collect 👍.</span></li>
    <li><b>Win</b><span>Most votes when the week closes (Sunday 11:59pm PT) wins. We announce it on Instagram${env.INSTAGRAM_HANDLE ? ` (@${env.INSTAGRAM_HANDLE})` : ""}; DM us from the handle you entered to claim the prize.</span></li>
  </ol>
</section>`;
}

async function pastWinnersStrip(env: Env, excludeWeek?: number) {
  const list = (await winners(env, 5)).filter((w) => w.id !== excludeWeek).slice(0, 4);
  if (!list.length) return "";
  return html`
<section class="section" aria-labelledby="pw-title">
  <div class="section__head"><h2 id="pw-title">Past winners</h2><a class="link" href="/wall/winners">See all</a></div>
  <div class="winners winners--strip">${list.map(winnerCard)}</div>
</section>`;
}

function winnerCard(w: Awaited<ReturnType<typeof winners>>[number]) {
  const p = w.post!;
  return html`<a class="winner" href="/wall/${w.slug}">
    <img src="${mediaUrl(p.thumb_key)}" alt="Winning photo by @${p.ig_handle}" loading="lazy">
    <span class="winner__meta"><span class="winner__week">Week ${w.number} · ${w.title}</span><b>${p.username}</b><span>@${p.ig_handle} · ${p.votes} 👍${w.prize ? ` · won ${w.prize}` : ""}</span></span>
  </a>`;
}

export async function wallPage(req: Request, env: Env, week: Week | null) {
  if (!week) {
    const body = html`<section class="soon"><p class="eyebrow">Weekly contest</p><h1 class="soon__title">The first contest starts soon.</h1>
      <p class="soon__lead">${env.INSTAGRAM_HANDLE ? html`Follow <a href="https://instagram.com/${env.INSTAGRAM_HANDLE}" target="_blank" rel="noopener">@${env.INSTAGRAM_HANDLE}</a> for the first theme.` : "Check back soon for the first theme."}</p></section>`;
    return htmlResponse(layout(env, { title: `Weekly contest · ${env.SITE_NAME}`, active: "wall", body }));
  }
  const state = weekState(week);
  const [posts, voter, upcoming] = await Promise.all([approvedPosts(env, week.id), deviceId(req, env), state === "closed" ? nextWeek(env) : Promise.resolve(null)]);
  const voted = await votedIds(env, week.id, voter);
  const winner = week.winner_post_id ? posts.find((p) => p.id === week.winner_post_id) : null;
  const open = state === "open";
  const site = env.SITE_NAME || "Social Wall";

  const body = html`
<section class="hero">
  <p class="eyebrow">Week ${week.number} · ${state === "open" ? "Open now" : state === "upcoming" ? "Coming up" : "Closed"}</p>
  <h1 class="hero__title">${week.title}</h1>
  ${week.description ? html`<p class="hero__lead">${week.description}</p>` : ""}
  <div class="hero__row">
    ${week.prize ? html`<p class="prize">Most 👍 wins <b>${week.prize}</b></p>` : ""}
    ${countdownHtml(week)}
  </div>
  <div class="hero__cta">
    ${open ? html`<a class="btn btn--dark" href="/wall/${week.slug}/enter">Upload your photo</a>` : ""}
    ${!open && upcoming ? html`<a class="btn btn--dark" href="/wall/${upcoming.slug}">Next week: ${upcoming.title}</a>` : ""}
    <a class="btn btn--light" href="#how">How it works</a>
  </div>
  ${
    winner
      ? html`<div class="winner-banner"><img src="${mediaUrl(winner.thumb_key)}" alt=""><span><b>Winner: ${winner.username}</b> <a href="https://instagram.com/${winner.ig_handle}" target="_blank" rel="noopener">@${winner.ig_handle}</a> · ${winner.votes} 👍</span></div>`
      : state === "closed" && posts.length
        ? html`<p class="muted">Voting has closed. We'll announce the winner on Instagram soon.</p>`
        : ""
  }
</section>

<div class="stage">
  <div id="wall" class="wall"
    data-endpoint="/api/weeks/${week.slug}/posts"
    data-wall="${week.slug}"
    data-share-url="${open ? `/wall/${week.slug}/enter` : ""}"
    data-share-label="Upload yours"
    ${open ? html`data-vote-url="/api/weeks/${week.slug}/vote"` : ""}
    data-report-url="/api/report"
    data-background="#ffffff"
    data-density="7"
    data-min-posts="0"
    data-shadow="true"
    data-empty-title="${open ? "Be the first on this week's wall" : "No photos on this wall"}"
    data-empty-text="${open ? "Upload a photo that fits the theme and start collecting votes." : ""}"
    role="region" aria-label="${week.title}: contest photos"></div>
</div>

${leaderboard(week, posts, voted, open)}
${howItWorks(env)}
${await pastWinnersStrip(env, week.id)}
`;
  const firstImage = posts[0] ? new URL(mediaUrl(posts[0].thumb_key), req.url).toString() : undefined;
  return htmlResponse(
    layout(env, {
      title: `Week ${week.number}: ${week.title} · ${site}`,
      description: `${week.prize ? `Win ${week.prize}. ` : ""}Upload a photo for this week's theme, "${week.title}", and get the most votes.`,
      active: "wall",
      image: firstImage,
      body,
      scripts: html`<script>window.CONTEST=${raw(JSON.stringify({ week: week.slug, open, turnstileSiteKey: env.TURNSTILE_SITE_KEY || "" }).replace(/</g, "\\u003c"))}</script>
<script src="/wall.js?v=${VERSION}" defer></script>
<script src="/site.js?v=${VERSION}" defer></script>`,
    }),
  );
}

// ── /wall/:slug/enter ──
export function enterPage(env: Env, week: Week) {
  const state = weekState(week);
  const site = env.SITE_NAME || "Social Wall";
  const body =
    state !== "open"
      ? html`<section class="soon"><h1 class="soon__title">${state === "upcoming" ? "This contest hasn't opened yet." : "This contest has closed."}</h1>
          <p class="soon__lead"><a href="/wall">See this week's contest</a></p></section>`
      : html`
<section class="enter">
  <a class="back" href="/wall/${week.slug}">← Week ${week.number}: ${week.title}</a>
  <h1>Upload your photo</h1>
  <p class="muted">Theme: <b>${week.title}</b>${week.prize ? html` · Most 👍 wins <b>${week.prize}</b>` : ""}. Closes ${fmtDateTime(week.ends_at - 60_000)}.</p>

  <form id="entry" class="form" novalidate>
    <label class="drop" id="drop">
      <input type="file" name="photo" id="photo" accept="image/*,.heic,.heif" required>
      <span class="drop__empty"><b>Choose a photo</b><span>JPG, PNG or iPhone photos</span></span>
      <img class="drop__preview" id="preview" alt="Your photo" hidden>
    </label>

    <label class="field"><span>Username</span>
      <input name="username" id="username" autocomplete="nickname" maxlength="24" required placeholder="How you'll show on the wall">
    </label>
    <label class="field"><span>Instagram handle</span>
      <span class="handle"><span aria-hidden="true">@</span><input name="handle" id="handle" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="31" required placeholder="yourhandle"></span>
      <small>If you win, DM us from this account to claim your prize.</small>
    </label>
    <label class="field"><span>Caption <em>(optional)</em></span>
      <input name="caption" id="caption" maxlength="140" placeholder="Say something about your photo">
    </label>
    <label class="check"><input type="checkbox" name="agree" id="agree" value="yes" required>
      <span>I took this photo, everyone in it is OK with it being shared, I'm 18 or older, and I agree to the <a href="/wall/rules" target="_blank">rules</a>, including letting ${env.SPONSOR_NAME || site} repost it on Instagram.</span></label>
    <div id="turnstile" class="turnstile"></div>
    <p class="form__error" id="error" role="alert" hidden></p>
    <button class="btn btn--dark btn--block" id="submit" type="submit">Upload</button>
    <p class="muted small">One photo per person per week. We review every photo before it goes on the wall.</p>
  </form>

  <div class="done" id="done" hidden>
    <h2>You're in! 🎉</h2>
    <p id="done-text">We'll review your photo and put it on the wall soon, usually within a day. Then share the link to get votes.</p>
    <a class="btn btn--dark" href="/wall/${week.slug}">Back to the wall</a>
  </div>
</section>`;
  return htmlResponse(
    layout(env, {
      title: `Upload · Week ${week.number}: ${week.title} · ${site}`,
      active: "wall",
      body,
      scripts:
        state === "open"
          ? html`<script>window.CONTEST=${raw(JSON.stringify({ week: week.slug, open: true, turnstileSiteKey: env.TURNSTILE_SITE_KEY || "" }).replace(/</g, "\\u003c"))}</script>
<script src="/enter.js?v=${VERSION}" defer></script>`
          : undefined,
    }),
  );
}

// ── /wall/winners ──
export async function winnersPage(env: Env) {
  const list = await winners(env);
  const body = html`
<section class="hero hero--short"><p class="eyebrow">Hall of fame</p><h1 class="hero__title">Past winners</h1></section>
<section class="section">
  ${list.length ? html`<div class="winners">${list.map(winnerCard)}</div>` : html`<p class="muted">No winners yet. <a href="/wall">This week's contest</a> could be the first.</p>`}
</section>`;
  return htmlResponse(layout(env, { title: `Winners · ${env.SITE_NAME}`, active: "winners", body }));
}

// ── /wall/rules ──
export function rulesPage(env: Env) {
  const sponsor = env.SPONSOR_NAME || "[Sponsor legal name]";
  const contact = env.CONTACT_EMAIL || "[contact email]";
  const ig = env.INSTAGRAM_HANDLE ? `@${env.INSTAGRAM_HANDLE}` : "our Instagram account";
  const body = html`
<section class="prose">
  <h1>Official rules</h1>
  <p class="muted">Weekly photo contest. No purchase necessary.</p>
  <h2>1. Who runs it</h2>
  <p>The contest is run by ${sponsor} ("we"). It is not sponsored, endorsed, administered by or associated with Instagram or Meta.</p>
  <h2>2. Who can enter</h2>
  <p>You must be 18 or older. Void where prohibited. Our staff and their households can't win.</p>
  <h2>3. Contest weeks</h2>
  <p>Each contest runs from Monday 12:00am to Sunday 11:59pm Pacific Time. Each week's theme, prize and closing time are shown on its contest page.</p>
  <h2>4. How to enter</h2>
  <p>Upload one original photo that fits the week's theme, with a username and your Instagram handle. One entry per person per week. No purchase or account is needed. We review entries and may decline or remove any that are off-theme, offensive, misleading, someone else's work, show people who haven't agreed, or break these rules.</p>
  <h2>5. Voting and winner</h2>
  <p>Visitors can give each photo one 👍 vote. The approved entry with the most votes when the week closes wins; ties go to the earlier entry. We count votes in good faith and may remove votes or disqualify entries we believe used bots, fake accounts, vote trading or other manipulation. Our decision is final.</p>
  <h2>6. Prize</h2>
  <p>The prize for each week is shown on its contest page. We announce the winner on ${ig}. To claim it, DM ${ig} from the Instagram account you entered within 14 days of the announcement; we'll confirm the handle matches and arrange payment. If the winner can't be verified or doesn't respond in time, we may award the prize to the next entry. Winners are responsible for any taxes, and we may ask for information needed to pay the prize.</p>
  <h2>7. Your photo</h2>
  <p>You keep ownership of your photo. By entering you confirm you took it and that everyone in it agreed to it being shared, and you give ${sponsor} a free, worldwide, non-exclusive license to show it on this site and to repost it, credited to your handle, on our social media to promote the contest. You can ask us to remove it at any time at ${contact}.</p>
  <h2>8. Privacy</h2>
  <p>We store your username, Instagram handle, caption and photo to run the contest. We don't ask for your name, email or address. To stop vote cheating we keep a hashed (not readable) form of the network you entered or voted from.</p>
  <h2>9. Questions</h2>
  <p>Contact ${contact}.</p>
</section>`;
  return htmlResponse(layout(env, { title: `Official rules · ${env.SITE_NAME}`, active: "rules", body }));
}

export function notFound(env: Env) {
  return htmlResponse(layout(env, { title: "Not found", body: html`<section class="soon"><h1 class="soon__title">Page not found</h1><p class="soon__lead"><a href="/wall">Go to this week's contest</a></p></section>` }), 404);
}
