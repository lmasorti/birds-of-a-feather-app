// Events and Clubs for the State College area.
//   Events: Penn State campus events from Penn State Discover (discover.psu.edu, a Campus Labs Engage site),
//           plus local events (live music, shows, trivia, food and drink specials, festivals, games...)
//           from the Happy Valley Adventure Bureau's calendar (happyvalley.com), both through their public search.
//   Clubs:  student organizations at Penn State University Park, from Penn State Discover.
// GET /api/campus -> { events: [...], clubs: [...], at }
//   event: { id, kind:"event", src:"psu"|"local", group, name, org, start, end, allDay, where, city, lat, lon, image, cats, perks, desc, url, tags }
//   club:  { id, kind:"club", group, name, short, image, cats, desc, url, tags }
// GET /api/campus?img=<Happy Valley image URL> -> that image shrunk to 900px wide (theirs are 1–3 MB).
// tags are the five personality traits the app matches on (social energy, novelty, pace, setting, structure).
// Results are kept for 30 minutes here and cached by Vercel's CDN, so the sources are asked rarely.
// If one source fails, the other's results are still returned.

import sharp from "sharp";

const BASE = "https://discover.psu.edu";
const IMG = "https://se-images.campuslabs.com/clink/images/";
const HV = "https://api.happyvalley.com";
const TTL = 30 * 60 * 1000;
let cache = null; // { at, data }

// Category or theme words -> trait changes [social, novelty, pace, setting, structure].
const RULES = [
  [/social|fan club|gaming|special interest/i, [15, 0, 0, 0, 0]],
  [/cultur|community|identity/i, [10, 15, 0, 0, 0]],
  [/\barts?\b|music|perform|theat|film/i, [0, 20, -5, 0, 0]],
  [/sport|dance|physical|athlet|recreation|fitness/i, [10, 0, 35, 20, 0]],
  [/agricultur|environment|outdoor|nature/i, [0, 5, 15, 40, 0]],
  [/engineer|technolog|science|math|business|entrepreneur|academic|learning|honor|humanit|graduate|professional|career/i, [-15, 0, -15, 0, 10]],
  [/relig|spiritual/i, [-5, 0, -20, 0, 5]],
  [/health|wellness/i, [-5, 0, 10, 0, 0]],
  [/civic|service|philanthrop|fundrais|thon|volunteer/i, [10, 0, 10, 0, 0]],
  [/politic|activism|advocacy/i, [5, 5, 0, 0, 0]],
  [/fratern|sororit|greek/i, [30, 0, 10, 0, 0]],
  [/content|media|journal|\bcreat/i, [0, 15, 0, 0, 0]],
  // Local events
  [/entertainment|concert|live music|\bband\b|\bdj\b|comedy|improv|\bdrag\b|karaoke|open mic/i, [15, 5, 15, 0, 0]],
  [/food|drink|brew|beer|wine|pub|happy hour|tasting|taco|trivia/i, [15, 0, 0, 0, -10]],
  [/festival|fair|parade|market/i, [15, 10, 10, 20, 0]],
  [/kids|family|storytime|toddler|prek/i, [-5, -5, -10, 0, 5]],
  [/workshop|class|lecture|conversation|seminar/i, [-10, 5, -15, 0, 10]],
];
function traits(base, words) {
  const t = base.slice();
  const text = words.filter(Boolean).join(" | ");
  for (const [re, d] of RULES) if (re.test(text)) d.forEach((v, i) => { t[i] += v; });
  return t.map(v => Math.max(5, Math.min(95, Math.round(v))));
}

// One category per event, shown as the Events filter choices. The title decides first, then the categories.
const EVENT_GROUPS = [
  ["Live music & shows", /live music|concert|\bband\b|\bdj\b|music|comedy|improv|\bdrag\b|karaoke|open mic|symphon|chorus|choir|orchestra|jazz|theat|musical|performance|monster truck|monster jam|circus|\bshow\b/i],
  ["Food & drink", /happy hour|trivia|taco|wine|beer|brew|pub\b|tasting|dinner|brunch|cocktail|food|drink|bar\b|spirits/i],
  ["Sports & fitness", /\bvs\.?\b|game|sport|athlet|5k|10k|\brun\b|race|yoga|fitness|wrestl|hockey|basketball|football|volleyball/i],
  ["Arts & learning", /\barts?\b|film|movie|museum|gallery|exhibit|craft|writ|book|lecture|talk|conversation|workshop|class|learning|science|history/i],
  ["Outdoors", /outdoor|nature|hike|bird|trail|park|garden|arboretum/i],
  ["Kids & family", /kids|family|storytime|toddler|prek|youth|children/i],
  ["Holiday", /holiday|christmas|hanukkah|santa|winter|seasonal|new year/i],
];
function eventGroup(title, cats) {
  // Classes and casino promotions first, so "Food Safety Workshop" isn't Food & drink and "Bonus Play Days" isn't a show.
  if (/workshop|\bclass\b|lecture|seminar|training|safety|webinar/i.test(title)) return "Arts & learning";
  if (/casino|bonus play|slots?\b/i.test(title + " " + cats.join(" "))) return "Other";
  for (const src of [title, cats.join(" | ")]) for (const [g, re] of EVENT_GROUPS) if (re.test(src)) return g;
  return "Other";
}
const CLUB_GROUPS = [
  ["Greek life", /fratern|sororit/i],
  ["Sports & outdoors", /club sport|sport|dance|physical|athlet|outdoor|recreation|fitness/i],
  ["Arts & media", /\barts?\b|music|perform|theat|film|media|content|creat/i],
  ["Culture & identity", /cultur|community|identity|international/i],
  ["Faith", /relig|spiritual|faith/i],
  ["Service & causes", /service|civic|philanthrop|fundrais|thon|volunteer|politic|activism|advocacy/i],
  ["Gaming & hobbies", /gaming|fan club|special interest|hobb/i],
  ["Academic & career", /engineer|technolog|science|math|business|entrepreneur|academic|honor|graduate|professional|humanit|agricultur|health|law/i],
];
const clubGroup = cats => { const t = cats.join(" | "); for (const [g, re] of CLUB_GROUPS) if (re.test(t)) return g; return "Other"; };

const THEMES = { CommunityService: "Community service", ThoughtfulLearning: "Learning", GroupBusiness: "Business", Spirituality: "Spirituality", Arts: "Arts", Social: "Social", Cultural: "Cultural", Athletics: "Athletics", Fundraising: "Fundraising" };

function text(html, max) {
  const s = String(html || "")
    .replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&ndash;|&mdash;/g, "–").replace(/&bull;/g, "•").replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : s;
}
const img = p => (p ? IMG + encodeURIComponent(p) + "?preset=med-w" : "");
const num = v => { const n = Number(v); return Number.isFinite(n) && n ? n : null; };

async function getJSON(path) {
  const r = await fetch(BASE + path, { headers: { accept: "application/json", "user-agent": "BirdsOfAFeather/1.0" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("Discover answered " + r.status);
  return r.json();
}

async function loadCampusEvents() {
  const now = new Date().toISOString();
  const q = `/api/discovery/event/search?endsAfter=${encodeURIComponent(now)}&orderByField=endsOn&orderByDirection=ascending&status=Approved&take=300&query=`;
  const j = await getJSON(q);
  const soon = Date.now() + 45 * 24 * 3600 * 1000;
  return (j.value || [])
    .filter(e => e.visibility === "Public" && Date.parse(e.startsOn) < soon)
    // Job and application postings are listed as long "events"; they aren't something to go to.
    .filter(e => !/\b(now hiring|hiring|work[- ]study|job|position|internship|apply|applications?)\b/i.test(e.name || ""))
    // In person at University Park only: not World Campus or online-only events.
    .filter(e => e.branchId !== 228955 && !/world campus/i.test((e.name || "") + " " + (e.organizationName || "")))
    .filter(e => !/\b(zoom|online|virtual|teams meeting|webinar)\b/i.test(e.location || ""))
    .map(e => {
      const cats = (e.categoryNames || []).filter(Boolean);
      const name = text(e.name, 120);
      return {
        id: "ev-" + e.id, kind: "event", src: "psu", group: eventGroup(name, [THEMES[e.theme] || e.theme || "", ...cats]),
        name, org: text(e.organizationName, 120), start: e.startsOn, end: e.endsOn, allDay: false,
        where: text(e.location, 140), city: "Penn State", lat: num(e.latitude), lon: num(e.longitude),
        image: img(e.imagePath) || img(e.organizationProfilePicture),
        cats: [THEMES[e.theme] || e.theme, ...cats].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).slice(0, 4),
        perks: (e.benefitNames || []).slice(0, 3),
        desc: text(e.description, 420), url: `${BASE}/event/${e.id}`,
        tags: traits([60, 55, 45, 25, 85], [e.theme, ...cats, e.name]),
      };
    })
    .filter(e => e.image);
}

async function loadLocalEvents() {
  const r = await fetch(HV + "/events/search", {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json", "user-agent": "BirdsOfAFeather/1.0" },
    body: JSON.stringify({ title: "", categories: null, limit: 600 }), signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw new Error("Happy Valley answered " + r.status);
  const list = await r.json();
  const now = Date.now(), soon = now + 45 * 24 * 3600 * 1000, seen = new Set();
  return (Array.isArray(list) ? list : [])
    .filter(e => e && e.enabled !== 0 && e.approved !== 0 && e.title && e.title !== "undefined" && e.main_img)
    .filter(e => !/cancel+ed|postponed|parking/i.test(e.title))
    // Casino promotions (free slot play, bonus points) are 21+ gambling offers, not events.
    .filter(e => !/casino/i.test(e.location_name || "") && !/slot play|casino|gambl/i.test((e.title || "") + " " + (e.content || "")))
    .filter(e => { const s = Date.parse(e.starts_at), en = Date.parse(e.ends_at || e.starts_at); return en > now && s < soon; })
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
    // Repeating events (every Tuesday, every day of a run) are listed once per date: keep the next one.
    .filter(e => { const k = (e.title + "|" + (e.location_name || "")).toLowerCase().replace(/\s+/g, " "); if (seen.has(k)) return false; seen.add(k); return true; })
    .map(e => {
      const cats = (e.d_categories || []).map(c => c && c.name).filter(Boolean);
      const name = text(e.title, 120);
      return {
        id: "hv-" + e.id, kind: "event", src: "local", group: eventGroup(name, cats),
        name, org: "", start: e.starts_at, end: e.ends_at || e.starts_at, allDay: !!(e.all_day || e.date_only),
        where: text(e.location_name, 120), city: text(e.city, 60),
        lat: num(e.location_latitude), lon: num(e.location_longitude),
        image: "/api/campus?img=" + encodeURIComponent(e.main_img),
        cats: cats.slice(0, 3), perks: [],
        desc: text(e.content, 420), url: `https://happyvalley.com/events/${encodeURIComponent(e.slug)}`,
        tags: traits([60, 55, 50, 30, 80], [...cats, name]),
      };
    });
}

async function loadClubs() {
  const page = skip => getJSON(`/api/discovery/search/organizations?top=1000&skip=${skip}`);
  const first = await page(0);
  let all = first.value || [];
  if ((first["@odata.count"] || 0) > all.length) all = all.concat((await page(all.length)).value || []);
  return all
    .filter(o => o.Status === "Active" && o.Visibility !== "Private" && o.ProfilePicture)
    // University Park only (not World Campus, Dickinson Law in Carlisle or outside businesses).
    .filter(o => (o.CategoryNames || []).some(c => /University Park/i.test(c)) || /University Park/i.test(o.Name))
    .map(o => {
      const cats = (o.CategoryNames || []).map(c => c.trim()).filter(c => c && !/University Park Orgs/i.test(c));
      return {
        id: "cl-" + o.Id, kind: "club", group: clubGroup(cats),
        name: text(o.Name, 120).replace(/\s+(at|-)\s+(Penn State\s+)?University Park$/i, "").replace(/\s+at Penn State$/i, ""), short: text(o.ShortName, 40),
        image: img(o.ProfilePicture), cats: cats.slice(0, 3),
        desc: text(o.Summary || o.Description, 260), url: `${BASE}/organization/${encodeURIComponent(o.WebsiteKey || o.Id)}`,
        tags: traits([60, 50, 45, 30, 70], [...cats, o.Name]),
      };
    });
}

// Shrink a Happy Valley event image (only their image server is allowed).
async function shrink(req, res, u) {
  let url;
  try { url = new URL(u); } catch { return res.status(400).end(); }
  if (url.protocol !== "https:" || url.hostname !== "api.happyvalley.com" || !url.pathname.startsWith("/app/cms/assets/")) return res.status(400).end();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) return res.status(502).end();
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 15 * 1024 * 1024) return res.status(413).end();
    const out = await sharp(buf, { failOn: "none" }).rotate().resize({ width: 900, withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=2592000, immutable");
    return res.status(200).send(out);
  } catch { return res.status(502).end(); }
}

export default async function handler(req, res) {
  if (req.query && req.query.img) return shrink(req, res, String(req.query.img));
  try {
    if (!cache || Date.now() - cache.at > TTL) {
      const [psu, local, clubs] = await Promise.allSettled([loadCampusEvents(), loadLocalEvents(), loadClubs()]);
      const ok = p => (p.status === "fulfilled" ? p.value : null);
      if (!ok(psu) && !ok(local) && !ok(clubs)) throw new Error("no sources");
      const prev = cache && cache.data;
      // A source that fails this time keeps its last good results.
      const events = [...(ok(psu) || (prev ? prev.events.filter(e => e.src === "psu") : [])), ...(ok(local) || (prev ? prev.events.filter(e => e.src === "local") : []))];
      cache = { at: Date.now(), data: { events, clubs: ok(clubs) || (prev ? prev.clubs : []), at: new Date().toISOString() } };
    }
    res.setHeader("Cache-Control", "public, s-maxage=1800, stale-while-revalidate=86400");
    return res.status(200).json(cache.data);
  } catch (e) {
    if (cache) { res.setHeader("Cache-Control", "no-store"); return res.status(200).json(cache.data); }
    res.setHeader("Cache-Control", "no-store");
    return res.status(502).json({ error: "Events and clubs aren't loading right now. Try again in a minute." });
  }
}
