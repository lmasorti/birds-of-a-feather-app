# Birds of a Feather

Find restaurants, cafés, bars, trails and things to do near you that match your personality.

Live site: https://birds-of-a-feather-app.vercel.app

## What's here

- `birds-of-a-feather/` – the website, deployed on Vercel
  - `index.html` – the app (swipe deck, quizzes, filters, reviews, details panel)
  - `nearby.js` – finds places near the visitor using free OpenStreetMap data (Nominatim, with Photon and Overpass as backups)
  - `api/whereami.js` – approximate location from the visitor's connection (used when they don't share their location)
  - `api/preview.js` – fetches a business website's preview photo and description
  - `api/reviews.js` – in-app reviews stored in a private Vercel Blob store
  - `img/` – photos for the curated State College picks; `img/stock/` – representative photos (credits in `img/stock/credits.json`)
- `birds-of-a-feather.html` – the earlier single-page prototype

## Deploy

From the `birds-of-a-feather` folder: `vercel deploy --prod`

Reviews need a Vercel Blob store connected to the project (it provides `BLOB_READ_WRITE_TOKEN`).

## Credits

Map data © OpenStreetMap contributors (ODbL). Photos from Wikimedia Commons; see the footer of the site and `img/stock/credits.json` for each photographer and license.
