// Finds the main photo a business shows for its own website: the og:image / twitter:image
// that sites provide for link previews. Accepts up to 20 website URLs per call.
// Guards against fetching private/internal addresses and limits time and size.
import dns from "node:dns/promises";
import net from "node:net";

const UA = "Mozilla/5.0 (compatible; BirdsOfAFeatherBot/1.0; +https://birds-of-a-feather-app.vercel.app)";
const cache = new Map(); // site URL -> { at, image }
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
    const r = await fetch(safe, { redirect: "manual", headers: { "User-Agent": UA, Accept: "text/html" }, signal: AbortSignal.timeout(5000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { url = new URL(r.headers.get("location"), safe).href; continue; }
    if (!r.ok || !(r.headers.get("content-type") || "").includes("html")) return null;
    // Read at most ~400 KB; the <head> is near the top.
    const reader = r.body.getReader();
    let html = "", bytes = 0;
    const dec = new TextDecoder();
    while (bytes < 400000) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      html += dec.decode(value, { stream: true });
      if (/<\/head>/i.test(html)) break;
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

function findImage(html, base) {
  const pick = metaPicker(html);
  let img = pick(["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"]);
  if (!img) img = ((html.match(/<link\b[^>]*rel=["']image_src["'][^>]*>/i) || [""])[0].match(/href=["']([^"']+)["']/i) || [])[1] || "";
  if (!img) return "";
  try {
    const u = new URL(img.replace(/&amp;/g, "&"), base);
    if (u.protocol === "http:") u.protocol = "https:"; // the site is https; avoid mixed content
    return u.protocol === "https:" ? u.href : "";
  } catch { return ""; }
}

async function infoFor(site) {
  const hit = cache.get(site);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  let image = "", desc = "";
  try {
    const page = await fetchHtml(site);
    if (page) { image = findImage(page.html, page.base); desc = findDescription(page.html); }
  } catch { /* nothing found */ }
  const info = { at: Date.now(), image, desc };
  cache.set(site, info);
  return info;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "public, max-age=86400");
  const raw = String((req.query && req.query.urls) || "");
  const urls = [...new Set(raw.split("|").map((s) => s.trim()).filter(Boolean))].slice(0, 20);
  if (!urls.length) return res.status(400).json({ error: "Pass ?urls=site1|site2" });
  const images = {}, descs = {};
  await Promise.all(urls.map(async (u) => { const i = await infoFor(u); images[u] = i.image; descs[u] = i.desc; }));
  return res.status(200).json({ images, descs });
}
