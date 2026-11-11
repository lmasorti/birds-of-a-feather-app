// Returns the visitor's approximate location, which Vercel derives from their IP address.
// Used only when the visitor declines to share their precise location. Nothing is stored.
function decode(v) {
  try { return v ? decodeURIComponent(String(v)) : ""; } catch { return String(v || ""); }
}

export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const lat = Number(req.headers["x-vercel-ip-latitude"]);
  const lon = Number(req.headers["x-vercel-ip-longitude"]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return res.status(422).json({ error: "no_location", message: "We couldn't tell where you are. Try allowing location access." });
  }
  const label = [decode(req.headers["x-vercel-ip-city"]), decode(req.headers["x-vercel-ip-country-region"])].filter(Boolean).join(", ");
  return res.status(200).json({ lat, lon, label });
}
