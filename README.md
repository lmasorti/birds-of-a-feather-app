# Birds of a Feather

Find restaurants, cafés, bars, trails and things to do near you that match your personality.

Live site: https://birds-of-a-feather-app.vercel.app

## How it works

1. **Take the quiz.** 15 quick statements score you on five traits: social energy, novelty, pace, setting and structure. An optional food quiz adds cuisines and diet.
2. **Swipe places near you.** Each card shows a real photo and a **% match**, which measures how close your five trait scores are to the place's. Skip or save.
3. **Save, review, go.** Keep favorites, read and write reviews (with photos), report problems, and open directions in Maps.

Modes: **Events**, **Clubs**, **Food**, **Activities**, **All** (food and activities), and **Custom** (Pro). Custom search lets you type anything, from a DMV to a barber to a late-night taco spot. The Filters menu sorts results and filters by category (and Food by cuisine).

**Events** shows what's happening around State College, soonest first: local concerts, shows, DJs, trivia, food and drink specials, festivals and games from the [Happy Valley events calendar](https://happyvalley.com/events), plus Penn State campus events from [Penn State Discover](https://discover.psu.edu). Categories: Live music & shows, Food & drink, Sports & fitness, Arts & learning, Outdoors, Kids & family, Holiday. Casino promotions and job postings are left out.

**Clubs** shows Penn State University Park student organizations from Penn State Discover, best match first, with categories like Sports & outdoors, Arts & media, Culture & identity, Greek life and Academic & career.

Both appear within 25 miles of State College; elsewhere the app explains they're State College only for now. Each card links to the event or club's own page.

**Plans:** Free covers the swipe deck, both quizzes, saved places and reviews. **Pro** is a one-time **$1** payment through Stripe and unlocks Custom search. A demo account (Pro) is available from the sign-in dialog.

## What's here

- `birds-of-a-feather/`: the website, deployed on Vercel
  - `index.html`: the app (swipe deck, quizzes, filters, accounts, reviews, details panel)
  - `nearby.js`: finds places near the visitor using free OpenStreetMap data (Nominatim, with Photon and Overpass as backups)
  - `api/auth.js`: sign up, log in and log out, and saving quiz answers, saved places and swipes to the account
  - `api/checkout.js`: the $1 Pro upgrade through Stripe Checkout
  - `api/campus.js`: events (Happy Valley calendar and Penn State Discover) and Penn State clubs (Discover), each given a category and personality traits worked out from its categories; also shrinks Happy Valley event images (cached 30 minutes)
  - `api/suggest.js`: location suggestions while typing (Open-Meteo, plus Photon for street addresses)
  - `api/whereami.js`: approximate location from the visitor's connection (used when they don't share their location)
  - `api/preview.js`: finds a business's photos on its own website
  - `api/gphoto.js`: Google Maps photos, only when `GOOGLE_MAPS_API_KEY` is set
  - `api/reviews.js`: in-app reviews and review photos, stored in a private Vercel Blob store
  - `api/report.js`: visitor reports about a place ("closed", "wrong photo"...), stored in Vercel Blob
  - `lib/db.js`: the Neon Postgres connection, the users table and signed login cookies
  - `img/`: photos for the curated State College picks; `img/stock/` holds representative photos (credits in `img/stock/credits.json`)
- `showcase/`: ENGR 310 Business Showcase kit (pitch script, 11×17 poster, QR table tent)
- `submission/`: course submissions
- `birds-of-a-feather.html`: the earlier single-page prototype

## Deploy

From the `birds-of-a-feather` folder: `vercel deploy --prod`

Environment variables on the Vercel project:

| Variable | Needed for |
|---|---|
| `DATABASE_URL` | Accounts. Added automatically when a Neon database is connected. |
| `SESSION_SECRET` | Optional. Signs the login cookie; otherwise derived from `DATABASE_URL`. |
| `STRIPE_SECRET_KEY` | The Pro upgrade (`sk_test_...` while testing, `sk_live_...` for real payments). |
| `STRIPE_PRICE_ID` | Optional. Uses a Stripe dashboard price instead of the built-in $1 price. |
| `BLOB_READ_WRITE_TOKEN` | Reviews and reports. Added when a Vercel Blob store is connected. |
| `GOOGLE_MAPS_API_KEY` | Optional. Google Maps photos. |

Passwords are stored as bcrypt hashes.

## Credits

Map data © OpenStreetMap contributors (ODbL). Photos from Wikimedia Commons; see the footer of the site and `img/stock/credits.json` for each photographer and license.
