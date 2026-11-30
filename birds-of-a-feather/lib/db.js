// Shared server code: the Neon database, the users table, and signed login cookies.
// Needs DATABASE_URL (added automatically when a Neon database is connected to the Vercel project).
// Optional SESSION_SECRET signs the login cookie; without it a secret is derived from DATABASE_URL.
import { neon } from "@neondatabase/serverless";
import bcrypt from "bcryptjs";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const DB_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
export const sql = DB_URL ? neon(DB_URL) : null;

export const DEMO_EMAIL = "demo@demo.com";
const DEMO_PASSWORD = "password123!";
const DEMO_ANSWERS = [4, 5, 2, 5, 4, 2, 3, 3, 3, 2, 2, 4, 5, 4, 2];

let ready = null;
// Creates the users table if it's missing and makes sure the demo account exists with Pro access.
export function ensureDb() {
  if (!sql) return Promise.reject(Object.assign(new Error("Database not connected"), { status: 503 }));
  if (!ready) {
    ready = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        zip TEXT,
        password_hash TEXT NOT NULL,
        is_pro BOOLEAN NOT NULL DEFAULT FALSE,
        stripe_session_id TEXT,
        paid_at TIMESTAMPTZ,
        profile JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_login_at TIMESTAMPTZ
      )`;
      const [demo] = await sql`SELECT id, password_hash, is_pro FROM users WHERE email = ${DEMO_EMAIL}`;
      if (!demo) {
        const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
        const profile = JSON.stringify({ answers: DEMO_ANSWERS, saved: [], swiped: {} });
        await sql`INSERT INTO users (email, name, zip, password_hash, is_pro, profile)
                  VALUES (${DEMO_EMAIL}, 'Demo', '16801', ${hash}, TRUE, ${profile}::jsonb)
                  ON CONFLICT (email) DO NOTHING`;
      } else if (!demo.is_pro || !(await bcrypt.compare(DEMO_PASSWORD, demo.password_hash))) {
        const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
        await sql`UPDATE users SET is_pro = TRUE, password_hash = ${hash} WHERE id = ${demo.id}`;
      }
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

export const hashPassword = (p) => bcrypt.hash(p, 10);
export const checkPassword = (p, h) => bcrypt.compare(p, h);

// What the browser gets back about the signed-in person (never the password hash).
export const publicUser = (u) => ({
  email: u.email, name: u.name, zip: u.zip || "", pro: !!u.is_pro, profile: u.profile || {},
});

/* ---- login cookie ---- */
const COOKIE = "bof_session";
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days
const secret = () => process.env.SESSION_SECRET || createHash("sha256").update("bof-session:" + DB_URL).digest("hex");
const sign = (v) => createHmac("sha256", secret()).update(v).digest("base64url");

export function setSession(res, userId) {
  const body = Buffer.from(JSON.stringify({ uid: userId, exp: Date.now() + MAX_AGE * 1000 })).toString("base64url");
  res.setHeader("Set-Cookie", `${COOKIE}=${body}.${sign(body)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`);
}
export function clearSession(res) {
  res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
}
export function sessionUserId(req) {
  const raw = String(req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="));
  if (!raw) return null;
  const [body, sig] = raw.slice(COOKIE.length + 1).split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(sign(body)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const { uid, exp } = JSON.parse(Buffer.from(body, "base64url").toString());
    return Number.isInteger(uid) && exp > Date.now() ? uid : null;
  } catch { return null; }
}
export async function currentUser(req) {
  const uid = sessionUserId(req);
  if (!uid) return null;
  const [u] = await sql`SELECT * FROM users WHERE id = ${uid}`;
  return u || null;
}

export async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch { return {}; } }
  return {};
}
