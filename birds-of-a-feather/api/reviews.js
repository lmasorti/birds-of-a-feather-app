// Reviews for places, stored in this project's private Vercel Blob store.
// Layout: reviews/<placeId>.json holds that place's reviews (newest first, max 200);
//         reviews/_summary.json holds { <placeId>: { sum, count } } for star badges.
// GET  /api/reviews?place=<id>          -> { reviews: [...], avg, count }
// GET  /api/reviews?places=<id>,<id>    -> { summary: { <id>: { avg, count } } }
// POST /api/reviews { place, name, rating, text } -> { ok: true, review }
import { get, put } from "@vercel/blob";

const MAX_PER_PLACE = 200;
const SUMMARY = "reviews/_summary.json";
const hits = new Map(); // ip -> [timestamps]
let summaryCache = null; // { at, data }

async function readJson(pathname, fallback) {
  try {
    const r = await get(pathname, { access: "private" });
    if (!r || r.statusCode !== 200) return fallback;
    return JSON.parse(await new Response(r.stream).text());
  } catch { return fallback; }
}

async function writeJson(pathname, data) {
  await put(pathname, JSON.stringify(data), {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
  });
}

async function getSummary() {
  if (summaryCache && Date.now() - summaryCache.at < 60000) return summaryCache.data;
  const data = await readJson(SUMMARY, {});
  summaryCache = { at: Date.now(), data };
  return data;
}

const validId = (s) => typeof s === "string" && /^[a-z0-9-]{2,40}$/i.test(s);
const clean = (s, n) => String(s || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const avgOf = (s) => (s && s.count ? Math.round((s.sum / s.count) * 10) / 10 : 0);

function limited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= 8) return true;
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(503).json({ error: "not_configured", message: "Reviews aren't switched on yet." });
  }

  try {
    if (req.method === "GET") {
      const q = req.query || {};
      if (q.places) {
        const ids = String(q.places).split(",").filter(validId).slice(0, 40);
        const all = await getSummary();
        const summary = {};
        for (const id of ids) if (all[id] && all[id].count) summary[id] = { avg: avgOf(all[id]), count: all[id].count };
        return res.status(200).json({ summary });
      }
      if (!validId(q.place)) return res.status(400).json({ error: "bad_place" });
      const reviews = await readJson(`reviews/${q.place}.json`, []);
      const count = reviews.length;
      const sum = reviews.reduce((s, r) => s + (r.rating || 0), 0);
      return res.status(200).json({ reviews: reviews.slice(0, 50), count, avg: count ? Math.round((sum / count) * 10) / 10 : 0 });
    }

    if (req.method === "POST") {
      const origin = String(req.headers.origin || ""), host = String(req.headers.host || "");
      try { if (origin && new URL(origin).host !== host) return res.status(403).json({ error: "forbidden" }); } catch {}
      const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
      if (limited(ip)) return res.status(429).json({ error: "rate_limited", message: "You've posted a lot of reviews. Try again later." });

      const b = typeof req.body === "object" && req.body ? req.body : {};
      const rating = Math.round(Number(b.rating));
      const review = { name: clean(b.name, 30) || "Someone", rating, text: clean(b.text, 600), at: Date.now() };
      if (!validId(b.place)) return res.status(400).json({ error: "bad_place", message: "Unknown place." });
      if (!(rating >= 1 && rating <= 5)) return res.status(400).json({ error: "bad_rating", message: "Pick 1 to 5 stars." });
      if (review.text.length < 3) return res.status(400).json({ error: "too_short", message: "Write a few words about your visit." });

      const path = `reviews/${b.place}.json`;
      const list = await readJson(path, []);
      list.unshift(review);
      const kept = list.slice(0, MAX_PER_PLACE);
      await writeJson(path, kept);

      const all = await readJson(SUMMARY, {});
      all[b.place] = { sum: kept.reduce((s, r) => s + r.rating, 0), count: kept.length };
      await writeJson(SUMMARY, all);
      summaryCache = { at: Date.now(), data: all };

      return res.status(200).json({ ok: true, review });
    }

    return res.status(405).json({ error: "method" });
  } catch (err) {
    console.error(err);
    return res.status(502).json({ error: "storage_error", message: "Reviews are unavailable right now. Try again soon." });
  }
}
