// One-time Cloudflare setup. Run after `npx wrangler login`:
//   npm run setup
// Creates the database and photo bucket, writes the database id into wrangler.toml,
// sets up the tables, deploys, and stores the secrets.
import { execSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const run = (cmd) => execSync(cmd, { encoding: "utf8", stdio: ["inherit", "pipe", "pipe"] });
const step = (s) => console.log(`\n▸ ${s}`);

let toml = readFileSync("wrangler.toml", "utf8");
if (toml.includes("REPLACE_WITH_D1_ID")) {
  step("Creating the database (D1: contest)");
  let id;
  try {
    const out = run("npx wrangler d1 create contest");
    id = out.match(/"?database_id"?\s*[:=]\s*"([0-9a-f-]{36})"/)?.[1];
  } catch (e) {
    // Already exists: look it up
    const list = JSON.parse(run("npx wrangler d1 list --json"));
    id = list.find((d) => d.name === "contest")?.uuid;
  }
  if (!id) throw new Error("Couldn't find the new database's id. Run `npx wrangler d1 list` and paste it into wrangler.toml.");
  toml = toml.replace("REPLACE_WITH_D1_ID", id);
  writeFileSync("wrangler.toml", toml);
  console.log(`  database_id = ${id} (saved in wrangler.toml)`);
} else {
  step("Database already set in wrangler.toml");
}

step("Creating the photo bucket (R2: social-wall-contest-media)");
try {
  run("npx wrangler r2 bucket create social-wall-contest-media");
  console.log("  created");
} catch (e) {
  console.log(/already exists|already own/i.test(String(e.stderr || e.message)) ? "  already exists" : String(e.stderr || e.message));
}

step("Building and deploying (tables, then the site)");
spawnSync("npm", ["run", "deploy"], { stdio: "inherit" });

step("Secrets");
const put = (name, value) => spawnSync("npx", ["wrangler", "secret", "put", name], { input: value, stdio: ["pipe", "inherit", "inherit"] });
put("SESSION_SECRET", randomBytes(32).toString("base64url"));
console.log("  SESSION_SECRET set (random)");
console.log("  Now choose your admin password:");
spawnSync("npx", ["wrangler", "secret", "put", "ADMIN_PASSWORD"], { stdio: "inherit" });

console.log(`
Done. Open https://socialwallapp.com/admin to create the first week.
(The domain can take a few minutes to start working the first time.)
Before you share the link, add the bot check: see "Turnstile" in the README.`);
