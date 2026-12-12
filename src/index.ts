import { handleAdmin } from "./admin";
import { createEntry, media, report, vote, wallData } from "./api";
import { currentWeek, getWeekBySlug } from "./data";
import { json, type Env } from "./lib";
import { enterPage, homePage, notFound, rulesPage, wallPage, winnersPage } from "./pages";

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    // www → bare domain
    if (url.hostname.startsWith("www.")) {
      url.hostname = url.hostname.slice(4);
      return Response.redirect(url.toString(), 301);
    }
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = req.method;
    try {
      if (path === "/" && method === "GET") return homePage(env);
      if (path.startsWith("/media/") && method === "GET") return media(req, env, path.slice(7), ctx);
      if (path === "/admin" || path.startsWith("/admin/")) return handleAdmin(req, env, path);

      if (path === "/api/report" && method === "POST") return report(req, env);
      let m = path.match(/^\/api\/weeks\/([a-z0-9-]+)\/(posts|entries|vote)$/);
      if (m) {
        if (m[2] === "posts" && method === "GET") return wallData(req, env, m[1]);
        if (m[2] === "entries" && method === "POST") return createEntry(req, env, m[1]);
        if (m[2] === "vote" && method === "POST") return vote(req, env, m[1]);
        return json({ error: "Method not allowed" }, 405);
      }

      if (method !== "GET" && method !== "HEAD") return json({ error: "Method not allowed" }, 405);
      if (path === "/wall") return wallPage(req, env, await currentWeek(env));
      if (path === "/wall/winners") return winnersPage(env);
      if (path === "/wall/rules") return rulesPage(env);
      if ((m = path.match(/^\/wall\/([a-z0-9-]+)(\/enter)?$/))) {
        const week = await getWeekBySlug(env, m[1]);
        if (!week) return notFound(env);
        return m[2] ? enterPage(env, week) : wallPage(req, env, week);
      }
      return notFound(env);
    } catch (err) {
      console.error(JSON.stringify({ level: "error", path, message: String((err as Error)?.stack || err) }));
      return path.startsWith("/api/") ? json({ error: "Something went wrong. Please try again." }, 500) : new Response("Something went wrong.", { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;
