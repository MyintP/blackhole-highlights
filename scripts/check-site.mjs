// Static checks for the built site (run in CI and before deploying):
// internal links and #anchors resolve, pages have title/description/canonical/one h1, JS imports resolve,
// data files parse and have the expected shape, and no secrets or placeholder text are committed.
import { readFile, readdir, stat } from "node:fs/promises";
import { execSync } from "node:child_process";

const root = new URL("../", import.meta.url);
const read = p => readFile(new URL(p, root), "utf8");
const exists = p => stat(new URL(p, root)).then(() => true, () => false);
const errors = [];
const fail = (where, msg) => errors.push(`${where}: ${msg}`);

const pages = (await readdir(root)).filter(f => f.endsWith(".html"));
const html = Object.fromEntries(await Promise.all(pages.map(async p => [p, await read(p)])));
const ids = p => new Set([...html[p].matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));

for (const p of pages) {
  const h = html[p];
  if (!/<html lang="en">/.test(h)) fail(p, "missing lang");
  if (!/<title>[^<]{10,}<\/title>/.test(h)) fail(p, "missing or short <title>");
  if (!/<meta name="description" content="[^"]{40,}">/.test(h)) fail(p, "missing or short meta description");
  if (p !== "404.html" && !/<link rel="canonical" href="https:\/\/myintp\.github\.io\/blackhole-highlights\//.test(h)) fail(p, "missing canonical");
  if ((h.match(/<h1[\s>]/g) || []).length !== 1) fail(p, "should have exactly one <h1>");
  for (const m of h.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
    const url = m[1];
    if (/^(https?:|mailto:|data:|\/\/)/.test(url) || url.startsWith("/blackhole-highlights/")) continue;
    const [file, hash] = url.split("#");
    const target = file === "" ? p : file === "./" ? "index.html" : file.split("?")[0];
    if (!(await exists(target))) { fail(p, `broken link ${url}`); continue; }
    if (hash && target.endsWith(".html") && !ids(target).has(hash)) fail(p, `missing anchor ${url}`);
  }
}

// JS: relative imports resolve, no placeholder markers
const jsFiles = ["assets/js/lib.js", "assets/js/app.js", ...(await readdir(new URL("assets/js/pages/", root))).map(f => "assets/js/pages/" + f)];
for (const f of jsFiles) {
  const src = await read(f);
  for (const m of src.matchAll(/from\s+"(\.{1,2}\/[^"]+)"/g)) {
    const target = new URL(m[1], new URL(f, root));
    if (!(await stat(target).then(() => true, () => false))) fail(f, `import not found ${m[1]}`);
  }
  // links rendered by JS must also point at real pages and anchors
  for (const m of src.matchAll(/href="((?:[a-z]+\.html|\.\/))(#[a-z][\w-]*)?"/g)) {
    const target = m[1] === "./" ? "index.html" : m[1];
    if (!html[target]) fail(f, `links to missing page ${m[1]}`);
    else if (m[2] && !ids(target).has(m[2].slice(1))) fail(f, `links to missing anchor ${m[1]}${m[2]}`);
  }
}

// Every primary nav link resolves
for (const m of html["index.html"].matchAll(/<nav class="primary"[\s\S]*?<\/nav>/g)) for (const a of m[0].matchAll(/href="([^"]+)"/g))
  if (!(await exists(a[1] === "./" ? "index.html" : a[1]))) fail("nav", `dead link ${a[1]}`);

// Data shape
const data = async n => JSON.parse(await read(`data/${n}.json`));
try {
  const site = await data("site");
  const games = site.schedule?.games || [];
  // Health: critical data present, counts plausible, timestamps valid
  const when = (f, v) => { if (v == null || isNaN(new Date(v))) fail(f, `bad timestamp ${v}`); };
  when("data/site.json", site.updated);
  if (site.checked) when("data/site.json", site.checked);
  if (games.length < 17) fail("data/site.json", `schedule has ${games.length} games (expected 17)`);
  for (const g of games) if (!g.id || !g.opp?.abbr || isNaN(new Date(g.date)) || (g.final && !g.score)) { fail("data/site.json", `bad game ${g.id}`); break; }
  if ((site.standings?.west?.length ?? 0) !== 4) fail("data/site.json", "AFC West standings should have 4 teams");
  if (site.next && !games.some(g => g.id === site.next.id)) fail("data/site.json", "next game not in schedule");
  if (site.week && !Array.isArray(site.week.games)) fail("data/site.json", "week.games missing");
  const news = await data("news");
  if ((news.items?.length ?? 0) < 20) fail("data/news.json", `only ${news.items?.length ?? 0} stories`);
  for (const i of news.items) if (!i.title || !/^https?:\/\//.test(i.link) || isNaN(new Date(i.date)) || !i.src || !i.kind) { fail("data/news.json", `bad item ${i.id}`); break; }
  for (const n of ["odds", "stats", "games", "media", "history", "editorial"]) await data(n);
  const desk = await data("desk");
  const deskIds = new Set();
  const sitemap = await read("sitemap.xml");
  for (const a of desk.articles || []) {
    if (!a.id || !/^[a-z0-9-]+$/.test(a.id) || !a.headline || isNaN(new Date(a.date)) || !Array.isArray(a.body) || !a.body.length) { fail("data/desk.json", `bad article ${a.id}`); continue; }
    if (deskIds.has(a.id)) fail("data/desk.json", `duplicate id ${a.id}`);
    deskIds.add(a.id);
    if (a.ai && !a.sources?.length) fail("data/desk.json", `${a.id}: AI-written article needs sources`);
    for (const src of a.sources || []) if (!src.label || !/^https:\/\//.test(src.url || "")) fail("data/desk.json", `${a.id}: source needs a label and HTTPS URL`);
    const file = `story-${a.id}.html`;
    if (!html[file]?.includes('property="og:type" content="article"')) fail(file, "missing article page or metadata");
    if (!html["story.html"].includes(`href="${file}"`)) fail("story.html", `missing archive link to ${file}`);
    if (!sitemap.includes(`/${file}</loc>`)) fail("sitemap.xml", `missing ${file}`);
  }
  // nflverse files appear after the update job's first nflverse pass; until then pages show their empty states
  const optional = async n => { try { return await data(n); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
  await optional("breakdown");
  const pl = (await optional("players")) || { players: [] };
  if (!Array.isArray(pl.players)) fail("data/players.json", "no players list");
  if (pl.players?.length && pl.players.length < 20) fail("data/players.json", `only ${pl.players.length} players`);
  if (pl.fetched) when("data/players.json", pl.fetched);
  const stats = await data("stats");
  if ((stats.roster?.length ?? 0) < 40) fail("data/stats.json", `roster has ${stats.roster?.length ?? 0} players`);
  const odds = await data("odds");
  for (const [id, c] of Object.entries(odds.closing || {})) if (c.spread == null || isNaN(Number(c.spread)) || isNaN(new Date(c.asOf))) { fail("data/odds.json", `bad closing line ${id}`); break; }
  for (const p of pl.players || []) if (!p.id || !p.name || typeof p.stats !== "object") { fail("data/players.json", `bad player ${p.id}`); break; }
  if (new Set((pl.players || []).map(p => p.id)).size !== (pl.players || []).length) fail("data/players.json", "duplicate player ids");
} catch (e) { fail("data", e.message); }

// Secrets and placeholders in tracked files
const tracked = execSync("git ls-files", { cwd: root }).toString().split("\n").filter(f => /\.(html|js|mjs|json|md|yml|css|txt|xml)$/.test(f));
for (const f of tracked) {
  const src = await read(f).catch(() => "");
  if (/AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9]{20,}|xox[bap]-/.test(src)) fail(f, "possible secret");
  if (f !== "scripts/check-site.mjs" && /lorem ipsum|\bTODO\b|\bFIXME\b/i.test(src)) fail(f, "placeholder text");
}

if (errors.length) { console.error(errors.map(e => "  x " + e).join("\n")); console.error(`${errors.length} problem(s)`); process.exit(1); }
console.log(`site check passed: ${pages.length} pages, ${jsFiles.length} scripts, ${tracked.length} tracked files`);
