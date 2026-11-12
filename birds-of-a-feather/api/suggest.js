// Place suggestions while someone types in the location box.
// Cities and towns come from Open-Meteo's free place search (fast, no key). When the text looks
// like a street address (it has a number), Photon, a free OpenStreetMap search, is also asked,
// with a short time limit since it is sometimes slow. Repeat lookups are cached.
// GET /api/suggest?q=<text>&lat=<lat>&lon=<lon>  ->  { items: [{ label, sub, short, lat, lon }] }
const cache = new Map(); // key -> { at, data }
const TTL = 6 * 60 * 60 * 1000;
const UA = "BirdsOfAFeather/1.0 (+https://birds-of-a-feather-app.vercel.app)";
const US = { Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY", "District of Columbia": "DC" };
const stateOf = (cc, s) => (cc === "US" ? US[s] || s : s) || "";

async function towns(q) {
  // Open-Meteo matches the start of a place name; drop any ", State" part the visitor typed.
  const name = q.split(",")[0].trim();
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=10&language=en&format=json`, { signal: AbortSignal.timeout(3500) });
  if (!r.ok) return [];
  const d = await r.json();
  const hint = q.includes(",") ? q.split(",").slice(1).join(",").trim().toLowerCase() : "";
  return (d.results || [])
    // Cities, towns and villages only (not airports, buildings or neighborhoods).
    .filter((x) => /^(PPL|ADM)/.test(x.feature_code || "") && x.feature_code !== "PPLX")
    .filter((x) => !hint || [x.admin1, stateOf(x.country_code, x.admin1), x.country, x.country_code].some((v) => String(v || "").toLowerCase().startsWith(hint)))
    .map((x) => {
      const st = stateOf(x.country_code, x.admin1);
      const label = [x.name, x.country_code === "US" ? st : st || x.country].filter(Boolean).join(", ");
      return { label, sub: x.country_code === "US" ? "" : x.country || "", short: label, lat: x.latitude, lon: x.longitude, pop: x.population || 0, us: x.country_code === "US" };
    })
    // US places first, then the biggest places.
    .sort((a, b) => (b.us - a.us) || (b.pop - a.pop));
}

async function addresses(q, near) {
  try {
    const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=en${near}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(2500) });
    if (!r.ok) return [];
    const d = await r.json();
    return (d.features || []).map((f) => {
      const p = f.properties || {}, c = (f.geometry || {}).coordinates || [];
      const st = stateOf(p.countrycode, p.state);
      const street = [p.housenumber, p.street].filter(Boolean).join(" ");
      const town = p.city || p.town || p.village || p.county || "";
      const label = p.name || street;
      return { label, sub: [p.name && street ? street : "", town, st].filter(Boolean).join(", "), short: [label, town || st].filter(Boolean).join(", "), lat: c[1], lon: c[0] };
    }).filter((x) => x.label && Number.isFinite(x.lat));
  } catch { return []; }
}

export default async function handler(req, res) {
  const q = String((req.query && req.query.q) || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 80);
  if (q.length < 2) return res.status(400).json({ items: [] });
  const lat = Number(req.query.lat), lon = Number(req.query.lon);
  const near = Number.isFinite(lat) && Number.isFinite(lon) ? `&lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}` : "";
  const key = q.toLowerCase() + near;
  res.setHeader("Cache-Control", "public, max-age=3600");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return res.status(200).json(hit.data);
  const wantsAddress = /\d/.test(q);
  const [a, t] = await Promise.all([wantsAddress ? addresses(q, near) : [], towns(q).catch(() => [])]);
  const seen = new Set(), items = [];
  for (const x of [...a, ...t]) {
    const k = (x.label + "|" + x.sub).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k); items.push({ label: x.label, sub: x.sub, short: x.short, lat: x.lat, lon: x.lon });
    if (items.length >= 6) break;
  }
  const data = { items };
  if (items.length) { cache.set(key, { at: Date.now(), data }); if (cache.size > 3000) cache.delete(cache.keys().next().value); }
  return res.status(200).json(data);
}
