# Birds of a Feather: briefing for Claude

*Paste this into a Claude chat, or add it to a Claude Project's knowledge, so Claude knows where things stand. Last updated Dec 7, 2026.*

## The app

**Birds of a Feather** finds restaurants, cafés, bars, trails and things to do near you that match your personality. Live at https://birds-of-a-feather-app.vercel.app. Built by Lucas Masorti for ENGR 310 at Penn State.

- **How it works:** a 2-minute quiz (15 statements) scores you on five traits: social energy, novelty, pace, setting and structure. You then swipe cards of nearby places. Each card shows a real photo and a **% match** (how close your five scores are to the place's). Save or skip; saved places, reviews and a Report button are built in.
- **Modes:** **Events** and **Clubs** (new), Food, Activities, All (food and activities), and Custom (Pro).
- **Events** (added Dec 7, 2026): about 400 upcoming events around State College, soonest first. Local concerts, shows, DJs, trivia, food and drink specials, festivals and games come from the Happy Valley events calendar (happyvalley.com); Penn State campus events come from Penn State Discover (discover.psu.edu). Filter by Live music & shows, Food & drink, Sports & fitness, Arts & learning, Outdoors, Kids & family or Holiday.
- **Clubs** (added Dec 7, 2026): about 1,060 Penn State University Park student clubs from Penn State Discover, best match first, filterable by category (Greek life, Sports & outdoors, Arts & media, and more).
- Events and Clubs only work near State College (within 25 miles). Both sources are public searches the sites don't officially offer to other apps, so they could change without notice.
- **Business model:** Free covers the swipe deck, quizzes, saves and reviews. **Pro is a one-time $1** (Stripe) and unlocks Custom search (type anything: a barber, the DMV, a late-night taco spot). Next idea: local businesses pay to be featured to the users they match.
- **Built with:** a web app on Vercel, accounts in Neon Postgres (bcrypt-hashed passwords), Stripe payments, OpenStreetMap place data. A demo account (Pro) is available from the sign-in dialog.
- **Code:** github.com/lmasorti/birds-of-a-feather-app

## ENGR 310 Business Showcase

- **Selected to present.** Thursday, **Dec 10, 2026, 1–3 pm**, HUB-Robeson Center. Arrive by **12:50 pm** to set up.
- **Must stay the full two hours** to receive the award.
- Space: one-third of a 6-foot table (about 2 feet).
- A judge stops by for a **2–3 minute pitch**. Judges pick an overall winner (trophy).
- **Award:** up to **$500 in prototyping materials** bought on my behalf (not cash). Details on how to request materials were promised by Tue Dec 8.
- Confirmation was due by noon Mon Dec 7.

## Showcase materials (in the `showcase/` folder)

- **pitch.md:** a timed 2½-minute pitch (hook → what it is → live demo → why it works → business model → ask), 10 likely judge questions with answers, and a day-of checklist.
- **poster.pdf:** 11×17 poster with the problem, how it works, two phone screenshots, business model, tech, and a QR code to the site. **Approved as is; don't change it.**
- **table-tent.pdf:** letter-size, fold in half; "What's your kind of place?" with a QR code on both sides. Print 2–3.

## Recent app updates (Dec 7, 2026)

- Phone header fixed: logo and Sign in on the first row, tabs on the second.
- Empty "No ratings yet" lines hidden on cards.
- README updated.
- Clubs & Events added, then split into separate Events (now with local concerts, shows, trivia and food and drink specials) and Clubs modes.

## Still to do

- Test-scan the printed QR codes with a phone.
- Look up the real user count in the Neon users table (judges will likely ask).
- Print the poster at 11×17 and mount it; print the table tents.
- Before the showcase: set the demo device's location to State College, keep it charged, turn off auto-lock.
- Today's code changes aren't committed to git yet.
- Talking point to add to the pitch: "It also pulls live Penn State clubs and events and matches them to your personality."
