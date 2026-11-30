// Upgrading to Pro with Stripe Checkout (a one-time $1 payment).
// POST /api/checkout                    -> { url } of a Stripe Checkout page for the signed-in person
// GET  /api/checkout?session_id=cs_...  -> { pro } after Stripe sends them back; marks them Pro once paid
// Needs STRIPE_SECRET_KEY (sk_test_... while testing, sk_live_... for real payments).
// Optional STRIPE_PRICE_ID uses a price made in the Stripe dashboard instead of the built-in $1 price.
import Stripe from "stripe";
import { sql, ensureDb, currentUser, publicUser } from "../lib/db.js";

const PRICE_CENTS = 100;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const key = String(process.env.STRIPE_SECRET_KEY || "").trim();
  if (!key) return res.status(503).json({ error: "Payments aren't set up yet." });
  try { await ensureDb(); } catch { return res.status(503).json({ error: "Accounts aren't available right now." }); }

  const stripe = new Stripe(key);
  try {
    const u = await currentUser(req);
    if (!u) return res.status(401).json({ error: "Sign in or create an account to upgrade." });

    if (req.method === "POST") {
      if (u.is_pro) return res.json({ pro: true });
      const host = req.headers["x-forwarded-host"] || req.headers.host;
      const origin = `${host && host.startsWith("localhost") ? "http" : "https"}://${host}`;
      const line = process.env.STRIPE_PRICE_ID
        ? { price: process.env.STRIPE_PRICE_ID, quantity: 1 }
        : {
            quantity: 1,
            price_data: {
              currency: "usd",
              unit_amount: PRICE_CENTS,
              product_data: {
                name: "Birds of a Feather Pro",
                description: "Unlocks Custom search: find any kind of place near you, from a dentist to a smoke shop.",
              },
            },
          };
      const s = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [line],
        customer_email: u.email,
        client_reference_id: String(u.id),
        metadata: { user_id: String(u.id) },
        success_url: `${origin}/?checkout=success&session_id={CHECKOUT_SESSION_ID}#you`,
        cancel_url: `${origin}/?checkout=cancel#you`,
      });
      return res.json({ url: s.url });
    }

    if (req.method === "GET") {
      const id = String(req.query.session_id || "");
      if (!/^cs_[A-Za-z0-9_]+$/.test(id)) return res.status(400).json({ error: "Missing checkout session." });
      if (u.is_pro) return res.json({ pro: true, user: publicUser(u) });
      const s = await stripe.checkout.sessions.retrieve(id);
      if (s.client_reference_id !== String(u.id)) return res.status(403).json({ error: "That payment belongs to another account." });
      if (s.payment_status !== "paid") return res.json({ pro: false });
      const [nu] = await sql`UPDATE users SET is_pro = TRUE, stripe_session_id = ${s.id}, paid_at = now()
                             WHERE id = ${u.id} RETURNING *`;
      return res.json({ pro: true, user: publicUser(nu) });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (e) {
    console.error("checkout error", e);
    return res.status(500).json({ error: "Couldn't reach Stripe. Try again in a minute." });
  }
}
