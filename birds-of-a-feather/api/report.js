// Visitor reports about a place ("it's closed", "wrong photo", "not something this app should show"...).
// Each report is saved in the project's private Vercel Blob store as reports/<YYYY-MM-DD>/<time>-<placeId>.json,
// and reports/_counts.json keeps how many reports each place has, by reason.
// POST /api/report { place, name, addr, reason, note } -> { ok: true }
import { get, put } from "@vercel/blob";

const REASONS = {
  closed: "Permanently closed",
  location: "Wrong address or location",
  photo: "Photo isn't of this place",
  unwanted: "Not the kind of place this app should show",
  duplicate: "Duplicate listing",
  other: "Something else",
};
const COUNTS = "reports/_counts.json";
const hits = new Map(); // ip -> [timestamps]

const validId = (s) => typeof s === "string" && /^[a-z0-9-]{2,40}$/i.test(s);
const clean = (s, n) => String(s || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

function limited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= 20) return true;
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

async function readJson(pathname, fallback) {
  try {
    const r = await get(pathname, { access: "private" });
    if (!r || r.statusCode !== 200) return fallback;
    return JSON.parse(await new Response(r.stream).text());
  } catch { return fallback; }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  if (!process.env.BLOB_READ_WRITE_TOKEN) return res.status(503).json({ error: "not_configured", message: "Reports aren't switched on yet." });

  const origin = String(req.headers.origin || ""), host = String(req.headers.host || "");
  try { if (origin && new URL(origin).host !== host) return res.status(403).json({ error: "forbidden" }); } catch {}
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (limited(ip)) return res.status(429).json({ error: "rate_limited", message: "You've sent a lot of reports. Try again later." });

  const b = typeof req.body === "object" && req.body ? req.body : {};
  if (!validId(b.place)) return res.status(400).json({ error: "bad_place", message: "Unknown place." });
  if (!REASONS[b.reason]) return res.status(400).json({ error: "bad_reason", message: "Pick what's wrong." });
  const note = clean(b.note, 500);
  if (b.reason === "other" && note.length < 3) return res.status(400).json({ error: "too_short", message: "Tell us a little about what's wrong." });

  const at = Date.now();
  const report = { place: b.place, name: clean(b.name, 120), addr: clean(b.addr, 200), reason: b.reason, reasonText: REASONS[b.reason], note, at };
  try {
    const day = new Date(at).toISOString().slice(0, 10);
    await put(`reports/${day}/${at}-${b.place}.json`, JSON.stringify(report, null, 1), {
      access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true,
    });
    const counts = await readJson(COUNTS, {});
    const c = counts[b.place] || { name: report.name, total: 0, reasons: {} };
    c.name = report.name || c.name; c.total += 1; c.reasons[b.reason] = (c.reasons[b.reason] || 0) + 1; c.last = at;
    counts[b.place] = c;
    await put(COUNTS, JSON.stringify(counts), { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true });
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error(err);
    return res.status(502).json({ error: "storage_error", message: "Couldn't send your report. Try again soon." });
  }
}
