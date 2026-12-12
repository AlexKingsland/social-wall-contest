// Fill the LOCAL dev site with photos so you can see a populated wall.
//   npm run seed -- ~/Pictures/some-folder      (JPG/PNG files; up to 60 are used)
// Then: npm run dev → http://127.0.0.1:8787/wall/week-preview
// Only touches the local database and bucket (wrangler --local), never the live site.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir || !existsSync(dir)) {
  console.error("Usage: npm run seed -- <folder of JPG/PNG photos>");
  process.exit(1);
}
const files = readdirSync(dir)
  .filter((f) => /\.(jpe?g|png)$/i.test(f))
  .map((f) => join(dir, f))
  .filter((f) => statSync(f).size < 20 * 1024 * 1024)
  .slice(0, 60);
if (!files.length) {
  console.error("No JPG or PNG photos in that folder.");
  process.exit(1);
}

const wrangler = (...args) => execFileSync("npx", ["wrangler", ...args, "--local"], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
const sql = (q) => wrangler("d1", "execute", "contest", "--command", q);
const hasSips = (() => {
  try {
    execFileSync("which", ["sips"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const tmp = mkdtempSync(join(tmpdir(), "seed-"));

// A week that's open right now (this week's Monday, Pacific)
const todayPT = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const t = new Date(`${todayPT}T12:00:00Z`);
t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
const start = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), 8); // ≈ midnight PT
const slug = "week-preview";
console.log("Setting up the local database…");
execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "contest", "--local"], { stdio: ["pipe", "ignore", "ignore"], input: "y\n" });
console.log("Resetting the local preview week…");
sql(`DELETE FROM votes WHERE post_id IN (SELECT p.id FROM posts p JOIN weeks w ON w.id = p.week_id WHERE w.slug = '${slug}');
     DELETE FROM posts WHERE week_id IN (SELECT id FROM weeks WHERE slug = '${slug}');
     DELETE FROM weeks WHERE slug = '${slug}';
     INSERT INTO weeks (slug, number, title, description, prize, starts_at, ends_at, created_at)
     VALUES ('${slug}', 0, 'Golden hour', 'Your best shot of the hour before sunset.', '$50', ${start}, ${start + 7 * 864e5}, ${Date.now()});`);

const names = ["Maya", "Leo", "Ana", "Sam", "Priya", "Tom", "Zoe", "Kai", "Noah", "Ivy", "Eli", "Mia", "Omar", "Lily", "Jay", "Ruby", "Max", "Nina", "Ben", "Ella"];
const rows = [];
files.forEach((file, i) => {
  const id = `seed${String(i).padStart(4, "0")}`;
  const ext = /\.png$/i.test(file) ? "png" : "jpg";
  const key = `w/${slug}/${id}.${ext}`;
  const thumbKey = `w/${slug}/${id}_t.jpg`;
  let thumb = file;
  let w = null;
  let h = null;
  if (hasSips) {
    // macOS: make a 640px thumbnail like the upload page does, and read the size
    thumb = join(tmp, `${id}_t.jpg`);
    execFileSync("sips", ["-s", "format", "jpeg", "-Z", "640", file, "--out", thumb], { stdio: "ignore" });
    const info = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", file], { encoding: "utf8" });
    w = Number(info.match(/pixelWidth: (\d+)/)?.[1]) || null;
    h = Number(info.match(/pixelHeight: (\d+)/)?.[1]) || null;
  }
  wrangler("r2", "object", "put", `social-wall-contest-media/${key}`, "--file", file, "--content-type", ext === "png" ? "image/png" : "image/jpeg");
  wrangler("r2", "object", "put", `social-wall-contest-media/${thumbKey}`, "--file", thumb, "--content-type", "image/jpeg");
  const name = names[i % names.length] + (i >= names.length ? ` ${Math.floor(i / names.length) + 1}` : "");
  const handle = name.toLowerCase().replace(/\s+/g, ".") + ".shoots";
  const votes = Math.floor(Math.random() * 40);
  rows.push(`('${id}', (SELECT id FROM weeks WHERE slug = '${slug}'), '${name}', '${handle}', '', '${key}', '${thumbKey}', ${w ?? "NULL"}, ${h ?? "NULL"}, 'approved', ${votes}, 'seed-${id}', 'seed', ${Date.now() - i * 60000})`);
  process.stdout.write(`\r  ${i + 1}/${files.length} photos`);
});
sql(`INSERT INTO posts (public_id, week_id, username, ig_handle, caption, image_key, thumb_key, width, height, status, votes, device_id, ip_hash, created_at) VALUES ${rows.join(",")};`);
console.log(`\nDone. Run \`npm run dev\` and open http://127.0.0.1:8787/wall/week-preview`);
