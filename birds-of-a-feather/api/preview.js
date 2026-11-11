// Finds photos a business shows on its own website: the og:image / twitter:image it provides for
// link previews, its structured-data image, and large photos in the page itself (logos and icons
// are skipped). Returns the best one plus a few backups. Accepts up to 20 website URLs per call.
// Guards against fetching private/internal addresses and limits time and size.
import dns from "node:dns/promises";
import net from "node:net";
import sharp from "sharp";

const UA = "Mozilla/5.0 (compatible; BirdsOfAFeatherBot/1.0; +https://birds-of-a-feather-app.vercel.app)";
const cache = new Map(); // site URL -> { at, image, alts, desc }
const CACHE_MS = 7 * 24 * 60 * 60 * 1000;

function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:");
}

async function safeUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  if (u.port && !["80", "443"].includes(u.port)) return null;
  const host = u.hostname;
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return null;
  try {
    const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
    if (!addrs.length || addrs.some((a) => privateIp(a.address))) return null;
  } catch { return null; }
  return u;
}

async function fetchHtml(start) {
  let url = start;
  for (let hop = 0; hop < 4; hop++) {
    const safe = await safeUrl(url);
    if (!safe) return null;
    const r = await fetch(safe, { redirect: "manual", headers: { "User-Agent": UA, Accept: "text/html" }, signal: AbortSignal.timeout(6000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { url = new URL(r.headers.get("location"), safe).href; continue; }
    if (!r.ok || !(r.headers.get("content-type") || "").includes("html")) return null;
    // Read at most ~700 KB: the page body holds the photos when the preview image is only a logo.
    const reader = r.body.getReader();
    let html = "", bytes = 0;
    const dec = new TextDecoder();
    while (bytes < 700000) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      html += dec.decode(value, { stream: true });
    }
    try { reader.cancel(); } catch {}
    return { html, base: safe.href };
  }
  return null;
}

function metaPicker(html) {
  const metas = html.match(/<meta\b[^>]*>/gi) || [];
  return (names) => {
    for (const m of metas) {
      const key = (m.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i) || [])[1];
      const content = (m.match(/\bcontent\s*=\s*"([^"]*)"/i) || m.match(/\bcontent\s*=\s*'([^']*)'/i) || [])[1];
      if (key && content && names.includes(key.toLowerCase())) return content;
    }
    return "";
  };
}

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|rsquo|lsquo|rdquo|ldquo|ndash|mdash|hellip);/gi, (m, e) => {
    const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };
    if (e[0] === "#") { const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(code) ? String.fromCodePoint(code) : m; }
    return named[e.toLowerCase()] ?? m;
  });
}

// The site's own short summary (what search engines show), cleaned up.
function findDescription(html) {
  const pick = metaPicker(html);
  let d = pick(["og:description", "description", "twitter:description"]);
  d = decodeEntities(d).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (d.length < 25 || /^(home|welcome|just another wordpress site)\b/i.test(d)) return "";
  return d.slice(0, 400);
}

const LOGO = /logo|icon|favicon|(?:^|[\/_.-])fav(?:[-_.]|$)|sprite|badge|placeholder|spinner|loader|avatar|emoji|pixel|tracking|spacer|blank|button|arrow|social|facebook|instagram|twitter|yelp|tripadvisor|google|apple-touch|payment|visa|mastercard|seal|award|qr[-_]?code|wordmark|signature/i;
const NOT_PHOTO = /\.(svg|gif|ico)(\?|$)|^data:/i;

function absolute(raw, base) {
  try {
    const u = new URL(decodeEntities(String(raw).trim()), base);
    if (u.protocol === "http:") u.protocol = "https:"; // the site is https; avoid mixed content
    return u.protocol === "https:" ? u.href : "";
  } catch { return ""; }
}

// Size hints in the URL or tag (w_150, width="80", -150x150.jpg): skip anything clearly small.
function looksSmall(url, tag = "") {
  const w = Number((tag.match(/\bwidth=["']?(\d+)/i) || [])[1] || 0);
  if (w && w < 300) return true;
  const m = url.match(/[-_](\d{2,4})x(\d{2,4})\.(jpe?g|png|webp)/i) || url.match(/\bw_(\d{2,4})[,/]/i) || url.match(/[?&](?:w|width)=(\d{2,4})\b/i);
  return !!(m && Number(m[1]) < 300);
}

// Words that suggest a photo of the space or what they serve, versus a graphic.
const GOOD = /interior|inside|dining|restaurant|room|space|patio|terrace|bar|counter|kitchen|food|dish|plate|menu|pizza|burger|taco|sushi|ramen|noodle|coffee|latte|cafe|bakery|pastry|dessert|cocktail|drink|beer|wine|brunch|breakfast|lunch|dinner|steak|seafood|salad|sandwich|venue|stage|hall|gallery|museum|park|trail|lane|court|field|hero|slide|banner|gallery|photo|img_|dsc|pxl_|_mg_|\d{4}[-_]\d{2}/i;
const MEH = /\.png(\?|$)|text|graphic|flyer|poster|menu[-_]?pdf|coupon|gift[-_]?card|card|map|directions|team|staff|owner|chef[-_]?portrait|headshot|press/i;
function score(u, tag, i) {
  let s = 10 - i; // earlier in the page is a little better (hero photos come first)
  const hay = u + " " + tag;
  if (GOOD.test(hay)) s += 6;
  if (MEH.test(hay)) s -= 7;
  if (/\.(jpe?g|webp)(\?|$)/i.test(u)) s += 3;
  const w = Number((tag.match(/\bwidth=["']?(\d+)/i) || [])[1] || 0);
  if (w >= 800) s += 3;
  return s;
}
function findImages(html, base) {
  const pick = metaPicker(html), out = [], tags = {};
  const add = (raw, tag = "") => {
    if (!raw) return;
    const u = absolute(raw, base);
    if (!u || NOT_PHOTO.test(u) || LOGO.test(u) || LOGO.test(tag) || looksSmall(u, tag) || out.includes(u)) return;
    out.push(u); tags[u] = tag;
  };
  // 1) The preview image the site chose for itself.
  add(pick(["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"]), "og-preview");
  // 2) The image in its structured data (restaurants often list a photo there).
  for (const m of html.matchAll(/"image"\s*:\s*(?:\[\s*)?(?:\{[^}]*?"url"\s*:\s*)?"(https?:[^"]+)"/gi)) add(m[1].replace(/\\\//g, "/"), "structured photo");
  // 3) Photos in the page: <img> tags (including lazy-loading attributes) and background images.
  const start = html.search(/<body\b/i);
  const body = start >= 0 ? html.slice(start) : html;
  for (const m of body.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const src = (tag.match(/\b(?:data-src|data-image|data-lazy-src|data-original|src)\s*=\s*["']([^"']+)["']/i) || [])[1];
    const set = (tag.match(/\b(?:data-srcset|srcset)\s*=\s*["']([^"']+)["']/i) || [])[1];
    let biggest = "";
    if (set) {
      const parts = set.split(",").map((s) => s.trim().split(/\s+/)).filter((p) => p[0]);
      parts.sort((a, b) => parseInt(b[1] || "0", 10) - parseInt(a[1] || "0", 10));
      biggest = parts.length ? parts[0][0] : "";
    }
    add(biggest || src, tag);
    if (out.length >= 14) break;
  }
  for (const m of body.matchAll(/background(?:-image)?\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) { add(m[1], "background"); if (out.length >= 16) break; }
  // Wix sites keep their photos in page data ("uri":"abc~mv2.jpg") rather than in <img> tags.
  const wix = new Set();
  for (const m of html.matchAll(/"uri"\s*:\s*"([0-9a-z]+_[0-9a-f]+~mv2\.(?:jpe?g|webp))"/gi)) wix.add(m[1]);
  for (const m of html.matchAll(/static\.wixstatic\.com\/media\/([0-9a-z]+_[0-9a-f]+(?:~|%7E)mv2\.(?:jpe?g|webp))/gi)) wix.add(m[1].replace(/%7E/i, "~"));
  for (const f of [...wix].slice(0, 8)) add(`https://static.wixstatic.com/media/${f}/v1/fill/w_1200,h_900,al_c,q_85/${f}`, "wix photo");
  // Best first: photos of the space or the food over graphics, text and PNG artwork.
  return out.map((u, i) => [u, score(u, tags[u] || "", i)]).sort((a, b) => b[1] - a[1]).map((x) => x[0]).slice(0, 5);
}

// Look at the picture itself: logos and graphics are mostly see-through or a few flat colors;
// photos of a room or a plate have hundreds of shades. Unreadable files don't count as photos.
async function isPhoto(url) {
  try {
    const safe = await safeUrl(url);
    if (!safe) return false;
    const r = await fetch(safe, { headers: { "User-Agent": UA, Accept: "image/jpeg,image/png,image/webp;q=0.9,*/*;q=0.5" }, signal: AbortSignal.timeout(5000) });
    if (!r.ok || Number(r.headers.get("content-length") || 0) > 8e6) return false;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 8e6) return false;
    const img = sharp(buf, { failOn: "none" });
    const meta = await img.metadata();
    if ((meta.width || 0) < 360 || (meta.height || 0) < 200) return false;
    const { data } = await img.resize(64, 64, { fit: "fill" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const counts = new Map(); let clear = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 200) { clear++; continue; }
      const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const n = 64 * 64, top = Math.max(0, ...counts.values()) / n;
    return clear / n < 0.15 && top < 0.35 && counts.size >= 120;
  } catch { return false; }
}

async function infoFor(site) {
  const hit = cache.get(site);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  let images = [], desc = "";
  try {
    const page = await fetchHtml(site);
    if (page) {
      desc = findDescription(page.html);
      // Check the best candidates in order and keep up to 3 real photos.
      for (const u of findImages(page.html, page.base).slice(0, 6)) {
        if (await isPhoto(u)) images.push(u);
        if (images.length >= 3) break;
      }
    }
  } catch { /* nothing found */ }
  const info = { at: Date.now(), image: images[0] || "", alts: images.slice(1), desc };
  cache.set(site, info);
  return info;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "public, max-age=86400");
  const raw = String((req.query && req.query.urls) || "");
  const urls = [...new Set(raw.split("|").map((s) => s.trim()).filter(Boolean))].slice(0, 20);
  if (!urls.length) return res.status(400).json({ error: "Pass ?urls=site1|site2" });
  const images = {}, alts = {}, descs = {};
  await Promise.all(urls.map(async (u) => { const i = await infoFor(u); images[u] = i.image; alts[u] = i.alts || []; descs[u] = i.desc; }));
  return res.status(200).json({ images, alts, descs });
}
