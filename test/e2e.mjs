// End-to-end checks against a running dev server (npm run dev in another terminal).
//   BASE=http://127.0.0.1:8787 node test/e2e.mjs
// Wipes the LOCAL database first. Never point it at the live site.
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
// Uses this project's playwright; PLAYWRIGHT=/path/to/playwright overrides (e.g. a preinstalled browser)
const { chromium } = process.env.PLAYWRIGHT ? require(process.env.PLAYWRIGHT) : await import("playwright");

const BASE = process.env.BASE || "http://127.0.0.1:8787";
if (!/127\.0\.0\.1|localhost/.test(BASE)) throw new Error("e2e wipes the database; only run it against a local dev server");
const PASSWORD = (readFileSync(".dev.vars", "utf8").match(/^ADMIN_PASSWORD=(.*)$/m) || [])[1]?.trim();
const OUT = "test/out";
mkdirSync(OUT, { recursive: true });

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) console.log(`✓ ${name}`);
  else {
    failures++;
    console.log(`✗ ${name}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  }
};

// ── fresh local database ──
execSync(`npx wrangler d1 execute contest --local --command "DELETE FROM votes; DELETE FROM reports; DELETE FROM posts; DELETE FROM weeks;"`, { stdio: "ignore" });

// Pacific dates: the Monday of this week, last week and next week
const ymd = (d) => d.toISOString().slice(0, 10);
const todayPT = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const t = new Date(`${todayPT}T12:00:00Z`);
const monday = new Date(t);
monday.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
const addDays = (d, n) => {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x;
};

// ── HTTP helpers: each "visitor" keeps its own cookie and network ──
function visitor(ip) {
  let cookie = "";
  const req = async (path, init = {}) => {
    const headers = { ...(init.headers || {}), "CF-Connecting-IP": ip };
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(BASE + path, { ...init, headers, redirect: "manual" });
    const set = res.headers.get("set-cookie");
    if (set) {
      const jar = Object.fromEntries((cookie ? cookie.split("; ") : []).map((c) => c.split(/=(.*)/s).slice(0, 2)));
      for (const part of set.split(/,(?=\s*sw_)/)) {
        const [kv] = part.trim().split(";");
        const [k, v] = kv.split(/=(.*)/s);
        jar[k] = v;
      }
      cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
    }
    return res;
  };
  return { req, get cookie() { return cookie; } };
}
const admin = visitor("10.0.0.1");
const adminPost = (path, fields) =>
  admin.req(path, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: BASE }, body: new URLSearchParams(fields).toString() });

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });

// Real JPEGs drawn in the browser (different colors so the wall has variety)
const imgPage = await browser.newPage();
async function jpeg(w, h, hue, label) {
  const b64 = await imgPage.evaluate(
    ([w, h, hue, label]) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d");
      const grad = g.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, `hsl(${hue},80%,60%)`);
      grad.addColorStop(1, `hsl(${(hue + 60) % 360},80%,35%)`);
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#fff";
      g.font = `bold ${Math.round(w / 8)}px sans-serif`;
      g.fillText(label, w * 0.08, h * 0.55);
      return c.toDataURL("image/jpeg", 0.85).split(",")[1];
    },
    [w, h, hue, label],
  );
  return Buffer.from(b64, "base64");
}
async function enter(v, slug, { username, handle, caption = "", agree = true, photo, thumb }) {
  const fd = new FormData();
  fd.append("photo", new Blob([photo ?? (await jpeg(1200, 1500, 20, username))], { type: "image/jpeg" }), "p.jpg");
  fd.append("thumb", new Blob([thumb ?? (await jpeg(400, 500, 20, username))], { type: "image/jpeg" }), "t.jpg");
  fd.append("username", username);
  fd.append("handle", handle);
  fd.append("caption", caption);
  fd.append("width", "1200");
  fd.append("height", "1500");
  if (agree) fd.append("agree", "yes");
  const res = await v.req(`/api/weeks/${slug}/entries`, { method: "POST", body: fd });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const voteApi = async (v, slug, postId, on = true) => {
  const res = await v.req(`/api/weeks/${slug}/vote`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ postId, vote: on }) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

try {
  // ── pages before any contest ──
  let r = await fetch(BASE + "/");
  check("home page: 200 with 'More coming soon'", r.status === 200 && (await r.text()).includes("More coming soon"));
  r = await fetch(BASE + "/wall");
  check("/wall with no weeks: 'first contest starts soon'", (await r.text()).includes("first contest starts soon"));
  // (www → bare domain redirect only shows on the real domain; wrangler dev rewrites the Host header)

  // ── admin login ──
  r = await admin.req("/admin");
  check("admin requires login", r.status === 303 && r.headers.get("location") === "/admin/login");
  r = await adminPost("/admin/login", { password: "wrong" });
  check("wrong password rejected", r.status === 401);
  r = await adminPost("/admin/login", { password: PASSWORD });
  check("right password logs in", r.status === 303 && admin.cookie.includes("sw_admin="));
  r = await admin.req("/admin/login", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://evil.example" }, body: "password=x" });
  check("admin POST from another site is refused", r.status === 403);

  // ── weeks: last week (closed), this week (open), next week (upcoming) ──
  r = await adminPost("/admin/weeks", { number: "1", start: ymd(addDays(monday, -7)), title: "Morning light", description: "First light of the day.", prize: "$25" });
  check("create last week", r.status === 303);
  r = await adminPost("/admin/weeks", { number: "2", start: ymd(monday), title: "Golden hour", description: "Your best shot of the hour before sunset.", prize: "$50" });
  check("create this week", r.status === 303);
  const week2Admin = r.headers.get("location");
  r = await adminPost("/admin/weeks", { number: "3", start: ymd(addDays(monday, 7)), title: "Night city", prize: "$50" });
  check("create next week", r.status === 303);
  r = await adminPost("/admin/weeks", { number: "9", start: ymd(addDays(monday, 2)), title: "Overlap" });
  check("overlapping week refused", r.status === 409);
  r = await adminPost("/admin/weeks", { number: "2", start: ymd(addDays(monday, 70)), title: "Dup" });
  check("duplicate week number refused", r.status === 409);
  const dash = await (await admin.req("/admin")).text();
  check("dashboard lists the 3 weeks with states", /Week 1<\/b>[\s\S]*closed/.test(dash) && /Week 2<\/b>[\s\S]*open/.test(dash) && /Week 3<\/b>[\s\S]*upcoming/.test(dash));

  // ── entries ──
  const people = [
    ["Maya", "maya.shoots", "1.1.1.1"],
    ["Leo", "leo_r", "1.1.1.2"],
    ["Ana", "ana.k", "1.1.1.3"],
    ["Sam", "samclicks", "1.1.1.4"],
    ["Priya", "priya.p", "1.1.1.5"],
    ["Tom", "tommyt", "1.1.1.6"],
    ["Zoe", "zoe.v", "1.1.1.7"],
    ["Kai", "kai.photo", "1.1.1.8"],
  ];
  const entrants = {};
  for (const [i, [name, handle, ip]] of people.entries()) {
    const v = visitor(ip);
    const out = await enter(v, "week-2", { username: name, handle: "@" + handle, caption: `${name}'s golden hour`, photo: await jpeg(1200, 1500, i * 45, name), thumb: await jpeg(400, 500, i * 45, name) });
    entrants[handle] = { v, id: out.body.id };
    if (i === 0) check("entry accepted, waits for review", out.status === 201 && out.body.status === "pending", out);
  }
  check("8 entries created", Object.values(entrants).every((e) => e.id));
  let out = await enter(entrants["maya.shoots"].v, "week-2", { username: "Maya2", handle: "maya.other" });
  check("same device can't enter twice in a week", out.status === 409 && /already entered/.test(out.body.error), out);
  out = await enter(visitor("2.2.2.2"), "week-2", { username: "Faker", handle: "MAYA.SHOOTS" });
  check("same IG handle can't enter twice (any device, any case)", out.status === 409 && /@maya\.shoots already entered/.test(out.body.error), out);
  out = await enter(visitor("3.3.3.3"), "week-2", { username: "x", handle: "ok_handle" });
  check("username too short rejected", out.status === 400 && out.body.field === "username", out);
  out = await enter(visitor("3.3.3.3"), "week-2", { username: "Okay", handle: "bad handle!" });
  check("bad IG handle rejected", out.status === 400 && out.body.field === "handle", out);
  out = await enter(visitor("3.3.3.3"), "week-2", { username: "Okay", handle: "fine", agree: false });
  check("must agree to the rules", out.status === 400 && out.body.field === "agree", out);
  out = await enter(visitor("3.3.3.3"), "week-2", { username: "Okay", handle: "fine", photo: Buffer.from("<script>alert(1)</script>"), thumb: Buffer.from("x") });
  check("non-image file rejected", out.status === 415, out);
  out = await enter(visitor("3.3.3.3"), "week-3", { username: "Early", handle: "early" });
  check("can't enter a week that hasn't started", out.status === 409 && /hasn't started/.test(out.body.error), out);
  out = await enter(visitor("3.3.3.3"), "week-1", { username: "Late", handle: "late" });
  check("can't enter a closed week", out.status === 409 && /closed/.test(out.body.error), out);
  const shared = visitor("4.4.4.4");
  let netResults = [];
  for (let i = 0; i < 4; i++) netResults.push((await enter(visitor("4.4.4.4"), "week-2", { username: `Dorm${i}`, handle: `dorm_${i}` })).status);
  check("at most 3 entries per network per week", JSON.stringify(netResults) === JSON.stringify([201, 201, 201, 429]), netResults);

  // ── nothing public until approved ──
  let wall = await (await fetch(BASE + "/api/weeks/week-2/posts")).json();
  check("pending photos aren't on the wall", wall.items.length === 0, wall.items.length);
  const pendingPage = await (await admin.req(week2Admin)).text();
  (await import("node:fs")).writeFileSync(`${OUT}/admin-week.html`, pendingPage);
  check("admin sees the waiting photos", (pendingPage.match(/<article class="card/g) || []).length === 11, (pendingPage.match(/<article class="card/g) || []).length);
  check("waiting tab shows the count", /Waiting <span>11<\/span>/.test(pendingPage));
  const weekId = week2Admin.split("/").pop();
  r = await adminPost(`/admin/weeks/${weekId}/approve-all`, {});
  wall = await (await fetch(BASE + "/api/weeks/week-2/posts")).json();
  check("approve all → 11 photos on the wall", wall.items.length === 11, wall.items.length);
  check("wall items carry @handle, username, caption, votes", wall.items.some((i) => i.handle === "maya.shoots" && i.author === "Maya" && i.message === "Maya's golden hour" && i.votes === 0));

  // hide one, search, filter
  const db = (sql) => JSON.parse(execSync(`npx wrangler d1 execute contest --local --json --command "${sql}"`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))[0].results;
  const [dorm0] = db("SELECT id FROM posts WHERE ig_handle = 'dorm_0'");
  r = await adminPost(`/admin/posts/${dorm0.id}/hide`, { back: `/admin/weeks/${weekId}?status=approved` });
  check("hide redirects back to the filtered list", r.status === 303 && r.headers.get("location") === `/admin/weeks/${weekId}?status=approved`);
  wall = await (await fetch(BASE + "/api/weeks/week-2/posts")).json();
  check("hidden photo leaves the wall", wall.items.length === 10 && !wall.items.some((i) => i.handle === "dorm_0"));
  const search = await (await admin.req(`/admin/weeks/${weekId}?status=all&q=%40leo`)).text();
  check("admin search by @handle", (search.match(/<article class="card/g) || []).length === 1 && search.includes("@leo_r"));
  const hiddenTab = await (await admin.req(`/admin/weeks/${weekId}?status=hidden`)).text();
  check("hidden tab lists it", hiddenTab.includes("@dorm_1") === false && hiddenTab.includes("@dorm_0"));

  // ── votes ──
  const maya = wall.items.find((i) => i.handle === "maya.shoots").id;
  const leo = wall.items.find((i) => i.handle === "leo_r").id;
  const fan = visitor("5.5.5.5");
  let vr = await voteApi(fan, "week-2", maya);
  check("vote counts", vr.status === 200 && vr.body.votes === 1 && vr.body.voted === true, vr);
  check("first vote gives the device a cookie", fan.cookie.includes("sw_vid="));
  vr = await voteApi(fan, "week-2", maya);
  check("voting twice doesn't double count", vr.body.votes === 1);
  vr = await voteApi(fan, "week-2", maya, false);
  check("tapping again takes the vote back", vr.body.votes === 0 && vr.body.voted === false, vr);
  await voteApi(fan, "week-2", maya);
  wall = await (await fan.req("/api/weeks/week-2/posts")).json();
  check("wall shows which posts this visitor voted for", wall.items.find((i) => i.id === maya).voted === true && wall.items.find((i) => i.id === leo).voted === false);
  // one network, many devices: only 3 count
  const capped = [];
  for (let i = 0; i < 5; i++) capped.push((await voteApi(visitor("6.6.6.6"), "week-2", leo)).status);
  check("at most 3 votes per network per photo", JSON.stringify(capped) === JSON.stringify([200, 200, 200, 429, 429]), capped);
  for (let i = 0; i < 6; i++) await voteApi(visitor(`7.7.7.${i}`), "week-2", maya);
  vr = await voteApi(visitor("8.8.8.8"), "week-2", "nope");
  check("vote for an unknown post → 404", vr.status === 404);
  const hiddenId = db("SELECT public_id FROM posts WHERE ig_handle = 'dorm_0'")[0].public_id;
  vr = await voteApi(visitor("8.8.8.8"), "week-2", hiddenId);
  check("can't vote for a hidden photo", vr.status === 404);
  vr = await voteApi(visitor("8.8.8.8"), "week-3", maya);
  check("can't vote in a week that hasn't started", vr.status === 409 || vr.status === 404);

  // vote audit
  const [leoRow] = db("SELECT id FROM posts WHERE ig_handle = 'leo_r'");
  const audit = await (await admin.req(`/admin/posts/${leoRow.id}/votes`)).text();
  check("vote audit groups by network", /<b>3<\/b> votes from <b>1<\/b> networks/.test(audit), audit.match(/<p><b>.*?networks/)?.[0]);
  const ipHash = audit.match(/name="ip" value="([^"]+)"/)[1];
  r = await adminPost(`/admin/posts/${leoRow.id}/votes`, { ip: ipHash });
  check("admin can remove a network's votes", db(`SELECT votes FROM posts WHERE id = ${leoRow.id}`)[0].votes === 0);

  // reports
  const rep = await (await visitor("9.9.9.9").req("/api/report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ submissionId: leo, reason: "inappropriate", details: "test" }) })).json();
  check("report saved", rep.ok === true, rep);
  const reports = await (await admin.req("/admin/reports")).text();
  check("report shows in admin", reports.includes("Offensive or inappropriate") && reports.includes("@leo_r"));
  const repId = reports.match(/\/admin\/reports\/(\d+)\/resolve/)[1];
  await adminPost(`/admin/reports/${repId}/resolve`, {});
  check("report dismissed", !(await (await admin.req("/admin/reports")).text()).includes("@leo_r"));

  // media
  const item = wall.items[0];
  r = await fetch(BASE + item.thumb);
  check("photos served with long cache + CORS", r.status === 200 && r.headers.get("content-type") === "image/jpeg" && /immutable/.test(r.headers.get("cache-control") || "") && r.headers.get("access-control-allow-origin") === "*");
  r = await fetch(BASE + "/media/../secret");
  check("odd media paths 404", r.status === 404 || r.status === 400);

  // ── browser: the week page ──
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(BASE + "/wall");
  await page.waitForSelector(".ugme-canvas__gl", { timeout: 30000 });
  await page.waitForTimeout(2500);
  const shadow = await page.evaluate(() => getComputedStyle(document.querySelector("#wall")).boxShadow);
  check("/wall shows this week, with the wall", (await page.textContent("h1")) === "Golden hour");
  check("whole-wall shadow is on", shadow && shadow !== "none" && (await page.evaluate(() => getComputedStyle(document.querySelector("#wall")).borderRadius)) === "20px", shadow);
  check("prize + countdown shown", (await page.textContent(".prize")).includes("$50") && /Closes in \d/.test(await page.textContent(".countdown")));
  check("leaderboard ranks by votes", (await page.textContent(".board__item:first-child .board__who")).includes("maya.shoots"));
  await page.screenshot({ path: `${OUT}/week-desktop.png` });
  // leaderboard vote
  const before = Number(await page.textContent('.board__item[data-post="' + leo + '"] .vote__n'));
  await page.click('.board__item[data-post="' + leo + '"] .vote');
  await page.waitForFunction((id) => document.querySelector(`.board__item[data-post="${id}"] .vote`).classList.contains("vote--on") && !document.querySelector(`.board__item[data-post="${id}"] .vote`).disabled, leo);
  check("leaderboard 👍 votes", Number(await page.textContent('.board__item[data-post="' + leo + '"] .vote__n')) === before + 1);
  await page.reload();
  check("vote remembered after reload", await page.$eval('.board__item[data-post="' + leo + '"] .vote', (b) => b.classList.contains("vote--on")));
  // enter the wall, open a post, vote in the viewer
  await page.waitForSelector(".ugme-canvas__gl", { timeout: 30000 });
  await page.waitForTimeout(2000);
  check("no 'Upload yours' button on the wall (the page's button is the way in)", !(await page.$(".ugme-canvas .ugme-bar__share, .ugme-canvas a[href*='/enter']")));
  await page.click(".ugme-enter");
  await page.waitForTimeout(900);
  const exitBtn = await page.$(".ugme-canvas__exit");
  check("full screen: exit is an ✕ button (labelled for screen readers), no upload button", !!exitBtn && (await exitBtn.innerText()).trim() === "" && (await exitBtn.getAttribute("aria-label")) === "Exit full screen" && !(await page.$(".ugme-canvas a[href*='/enter']")));
  await page.screenshot({ path: `${OUT}/fullscreen.png` });
  const box = await page.locator(".ugme-canvas__gl").boundingBox();
  let opened = false;
  for (let y = box.y + 120; y < box.y + box.height - 80 && !opened; y += 60)
    for (let x = box.x + 150; x < box.x + box.width - 150 && !opened; x += 100) {
      await page.mouse.click(x, y);
      await page.waitForTimeout(350);
      opened = !!(await page.$(".ugme-overlay"));
    }
  check("post opens in the viewer", opened);
  if (opened) {
    const meta = await page.textContent(".ugme-overlay__meta");
    check("viewer shows username + @handle, not 'Verified buyer'", /@[a-z0-9._]+/.test(meta) && !meta.includes("Verified buyer"), meta);
    const id = await page.evaluate(() => {
      const h = document.querySelector(".ugme-overlay__handle").textContent.slice(1);
      return h;
    });
    const btn = page.locator(".ugme-vote");
    const n0 = Number(await btn.locator("span").textContent());
    const wasOn = await btn.evaluate((b) => b.classList.contains("ugme-vote--on"));
    await page.screenshot({ path: `${OUT}/viewer.png` });
    await btn.click();
    await page.waitForTimeout(800);
    const n1 = Number(await btn.locator("span").textContent());
    check("👍 in the viewer votes", n1 === n0 + (wasOn ? -1 : 1), { n0, n1, wasOn, id });
    const postId = await page.evaluate((h) => document.querySelector(`.board__item .board__who a[href$="/${h}"]`)?.closest(".board__item").getAttribute("data-post"), id);
    const boardN = Number(await page.textContent(`.board__item[data-post="${postId}"] .vote__n`));
    check("…and the leaderboard updates with it", boardN === n1, { boardN, n1 });
    await page.keyboard.press("Escape");
  }
  check("no page errors on the week page", errors.length === 0, errors);

  // ── browser: upload form (real file input, phone size) ──
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const up = await phone.newPage();
  const upErrors = [];
  up.on("pageerror", (e) => upErrors.push(e.message));
  await up.goto(BASE + "/wall/week-2/enter");
  check("success box and preview hidden until used", !(await up.isVisible("#done")) && !(await up.isVisible("#preview")));
  check("upload page shows Sunday 11:59 PM close", /Closes Sun, [A-Z][a-z]{2} \d+, 11:59/.test(await up.textContent(".enter .muted")), await up.textContent(".enter .muted"));
  await up.setInputFiles("#photo", { name: "big.jpg", mimeType: "image/jpeg", buffer: await jpeg(4032, 3024, 200, "PHONE") });
  await up.waitForSelector("#preview:not([hidden])", { timeout: 15000 });
  await up.fill("#username", "Phone Person");
  await up.fill("#handle", "@phone.person");
  await up.dispatchEvent("#handle", "input");
  check("typing @ in the handle field is dropped (the @ is shown already)", (await up.inputValue("#handle")) === "phone.person");
  await up.fill("#caption", "From my phone");
  await up.click("#submit");
  await up.waitForSelector("#error:not([hidden])");
  check("form asks to agree to the rules", (await up.textContent("#error")).includes("agree"));
  await up.check("#agree");
  await up.screenshot({ path: `${OUT}/upload-phone.png`, fullPage: true });
  await up.click("#submit");
  await up.waitForSelector("#done:not([hidden])", { timeout: 20000 });
  check("upload form works end to end", (await up.textContent("#done h2")).includes("You're in"));
  const [phoneRow] = db("SELECT width, height, username, ig_handle, caption, status FROM posts WHERE ig_handle = 'phone.person'");
  check("photo shrunk to 2048px in the browser before upload", phoneRow && phoneRow.width === 2048 && phoneRow.height === 1536, phoneRow);
  await up.goto(BASE + "/wall/week-2/enter");
  await up.setInputFiles("#photo", { name: "again.jpg", mimeType: "image/jpeg", buffer: await jpeg(800, 800, 100, "AGAIN") });
  await up.waitForSelector("#preview:not([hidden])");
  await up.fill("#username", "Again");
  await up.fill("#handle", "another.handle");
  await up.check("#agree");
  await up.click("#submit");
  await up.waitForSelector("#error:not([hidden])");
  check("form shows the one-per-week message", (await up.textContent("#error")).includes("already entered"));
  await up.goto(BASE + "/wall/week-2");
  await up.waitForSelector(".ugme-canvas__gl", { timeout: 30000 });
  await up.waitForTimeout(2500);
  await up.screenshot({ path: `${OUT}/week-phone.png` });
  check("no errors on phone pages", upErrors.length === 0, upErrors);

  // ── closed week: winner flow ──
  // move week 2 into the past so it closes (and week 1 earlier)
  const now = Date.now();
  db(`UPDATE weeks SET starts_at = starts_at - 1209600000, ends_at = ends_at - 1209600000 WHERE number = 1`);
  db(`UPDATE weeks SET starts_at = ${now - 8 * 86400000}, ends_at = ${now - 86400000} WHERE number = 2`);
  vr = await voteApi(fan, "week-2", maya, false);
  check("voting closes with the week", vr.status === 409);
  const closedPage = await (await fetch(BASE + "/wall/week-2")).text();
  check("closed week shows final standings, no upload button", closedPage.includes("Final standings") && !closedPage.includes("Upload your photo") && !closedPage.includes("data-vote-url"));
  check("closed week says the winner is coming", closedPage.includes("announce the winner"));
  const weekAdmin = await (await admin.req(`/admin/weeks/${weekId}`)).text();
  (await import("node:fs")).writeFileSync(`${OUT}/admin-week-closed.html`, weekAdmin);
  const topId = weekAdmin.match(/action="\/admin\/weeks\/\d+\/winner" class="inline"><input type="hidden" name="post" value="(\d+)"/)[1];
  check("admin suggests the top-voted photo first", Number(topId) === db("SELECT id FROM posts WHERE ig_handle = 'maya.shoots'")[0].id);
  await adminPost(`/admin/weeks/${weekId}/winner`, { post: topId });
  await adminPost(`/admin/weeks/${weekId}/paid`, { paid: "1" });
  const w = db(`SELECT winner_post_id, winner_paid FROM weeks WHERE id = ${weekId}`)[0];
  check("winner confirmed and marked paid", w.winner_post_id === Number(topId) && w.winner_paid === 1, w);
  const winnersPage = await (await fetch(BASE + "/wall/winners")).text();
  check("winners page lists Maya for week 2", winnersPage.includes("Week 2 · Golden hour") && winnersPage.includes("@maya.shoots") && winnersPage.includes("won $50"));
  const closedNow = await (await fetch(BASE + "/wall/week-2")).text();
  check("week page shows the winner banner", closedNow.includes("Winner: Maya"));
  const nextLink = await (await fetch(BASE + "/wall")).text();
  check("/wall after the week closes points to next week", nextLink.includes("Next week: Night city") || nextLink.includes("Night city"));
  r = await adminPost(`/admin/weeks/${weekId}/winner`, { post: String(db("SELECT id FROM posts WHERE ig_handle = 'dorm_0'")[0].id) });
  check("can't make a hidden photo the winner", r.status === 400);

  // delete removes the files
  const [leoFull] = db("SELECT id, image_key FROM posts WHERE ig_handle = 'leo_r'");
  await adminPost(`/admin/posts/${leoFull.id}/delete`, { back: "/admin" });
  r = await fetch(`${BASE}/media/${leoFull.image_key}?nocache=1`);
  check("deleting a photo removes it from storage", r.status === 404, r.status);

  await page.goto(BASE + "/wall/winners");
  await page.screenshot({ path: `${OUT}/winners.png`, fullPage: true });
  await page.goto(BASE + "/");
  await page.screenshot({ path: `${OUT}/home.png` });
} finally {
  await browser.close();
}
console.log(failures ? `\n✗ ${failures} failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
