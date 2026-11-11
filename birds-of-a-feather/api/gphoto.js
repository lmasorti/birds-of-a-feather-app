// Google Maps photos for places, through Google's Places API (New).
// Switched on only when the project has a GOOGLE_MAPS_API_KEY environment variable;
// without it this answers { off: true } and the site uses its other photo sources.
//
// GET /api/gphoto?q=<name, address>&lat=<lat>&lon=<lon>
//   -> { photo: "<image url>", by: "<photographer>" }  or  { photo: null }
//
// The key never reaches the browser: Google returns a short-lived image URL that the page shows.
const cache = new Map(); // "q|lat|lon" -> { at, data }
const hits = new Map();  // ip -> [timestamps]
const DAY = 24 * 60 * 60 * 1000;

function limited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60 * 1000);
  if (recent.length >= 60) return true;
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

export default async function handler(req, res) {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) {
    res.setHeader("Cache-Control", "public, max-age=300");
    return res.status(200).json({ off: true });
  }
  const q = String((req.query && req.query.q) || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 160);
  const lat = Number(req.query && req.query.lat), lon = Number(req.query && req.query.lon);
  if (q.length < 2 || !Number.isFinite(lat) || !Number.isFinite(lon)) return res.status(400).json({ error: "bad_request" });
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (limited(ip)) return res.status(429).json({ error: "rate_limited" });

  const ck = `${q.toLowerCase()}|${lat.toFixed(4)}|${lon.toFixed(4)}`;
  const c = cache.get(ck);
  if (c && Date.now() - c.at < DAY / 2) return res.status(200).json(c.data);

  try {
    // 1) Find the place on Google Maps, right where the map says it is.
    const s = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.id,places.displayName,places.photos" },
      body: JSON.stringify({ textQuery: q, maxResultCount: 1, locationBias: { circle: { center: { latitude: lat, longitude: lon }, radius: 300 } } }),
      signal: AbortSignal.timeout(6000),
    });
    const sd = await s.json();
    const photo = sd.places && sd.places[0] && sd.places[0].photos && sd.places[0].photos[0];
    let data = { photo: null };
    if (photo && photo.name) {
      // 2) Ask for an image URL for its top photo.
      const m = await fetch(`https://places.googleapis.com/v1/${photo.name}/media?maxWidthPx=1000&skipHttpRedirect=true&key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(6000) });
      const md = await m.json();
      const by = (photo.authorAttributions && photo.authorAttributions[0] && photo.authorAttributions[0].displayName) || "";
      if (md.photoUri) data = { photo: md.photoUri, by: String(by).slice(0, 80) };
    }
    cache.set(ck, { at: Date.now(), data });
    if (cache.size > 5000) cache.delete(cache.keys().next().value);
    return res.status(200).json(data);
  } catch (err) {
    console.error(err);
    return res.status(502).json({ photo: null });
  }
}
