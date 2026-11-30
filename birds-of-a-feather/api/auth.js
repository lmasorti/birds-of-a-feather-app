// Accounts, stored in the Neon users table.
// GET  /api/auth                                        -> { user } (null when signed out)
// POST /api/auth { action:"signup", name, email, password, profile? } -> { user }
// POST /api/auth { action:"login", email, password }    -> { user }
// POST /api/auth { action:"logout" }                    -> { ok }
// POST /api/auth { action:"save", profile }             -> { ok }  (quiz answers, saved places, swipes)
import {
  sql, ensureDb, hashPassword, checkPassword, publicUser,
  setSession, clearSession, currentUser, readBody,
} from "../lib/db.js";

const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const tries = new Map(); // ip -> recent failed logins
const MAX_PROFILE = 100_000;

function cleanProfile(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return {};
  const keep = {};
  for (const k of ["answers", "scores", "saved", "swiped", "food"]) if (p[k] !== undefined) keep[k] = p[k];
  const s = JSON.stringify(keep);
  return s.length > MAX_PROFILE ? null : keep;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    await ensureDb();
  } catch (e) {
    return res.status(503).json({ error: "Accounts aren't available right now. Try again in a minute." });
  }

  try {
    if (req.method === "GET") {
      const u = await currentUser(req);
      return res.json({ user: u ? publicUser(u) : null });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    const b = await readBody(req);
    const action = b.action;

    if (action === "signup") {
      const name = String(b.name || "").trim().slice(0, 60);
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      const err = !name ? "Enter your first name."
        : !okEmail(email) ? "Enter a valid email, like name@example.com."
        : password.length < 8 ? "Use a password with at least 8 characters." : "";
      if (err) return res.status(400).json({ error: err });
      const profile = cleanProfile(b.profile) || {};
      const hash = await hashPassword(password);
      const rows = await sql`INSERT INTO users (email, name, password_hash, profile, last_login_at)
        VALUES (${email}, ${name}, ${hash}, ${JSON.stringify(profile)}::jsonb, now())
        ON CONFLICT (email) DO NOTHING RETURNING *`;
      if (!rows.length) return res.status(409).json({ error: "That email already has an account. Log in instead." });
      setSession(res, rows[0].id);
      return res.json({ user: publicUser(rows[0]) });
    }

    if (action === "login") {
      const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "?";
      const now = Date.now();
      const recent = (tries.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
      if (recent.length >= 10) return res.status(429).json({ error: "Too many tries. Wait a few minutes and try again." });
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      if (!okEmail(email) || !password) return res.status(400).json({ error: "Enter your email and password." });
      const [u] = await sql`SELECT * FROM users WHERE email = ${email}`;
      if (!u || !(await checkPassword(password, u.password_hash))) {
        tries.set(ip, recent.concat(now));
        return res.status(401).json({ error: "That email and password don't match an account." });
      }
      tries.delete(ip);
      await sql`UPDATE users SET last_login_at = now() WHERE id = ${u.id}`;
      setSession(res, u.id);
      return res.json({ user: publicUser(u) });
    }

    if (action === "logout") {
      clearSession(res);
      return res.json({ ok: true });
    }

    if (action === "save") {
      const u = await currentUser(req);
      if (!u) return res.status(401).json({ error: "Sign in first." });
      const profile = cleanProfile(b.profile);
      if (!profile) return res.status(413).json({ error: "Too much data to save." });
      await sql`UPDATE users SET profile = ${JSON.stringify(profile)}::jsonb WHERE id = ${u.id}`;
      return res.json({ ok: true });
    }

    return res.status(400).json({ error: "Unknown action" });
  } catch (e) {
    console.error("auth error", e);
    return res.status(500).json({ error: "Something went wrong. Try again." });
  }
}
