# Crewfold

A day roster for volunteer coordinators at community events. Plan short shifts, see where helpers are missing, change assignments after a cancellation and catch overlapping bookings before printing a full roster.

## Run

Use Node.js 26 with npm (tested with Node 26.5). Extract the ZIP. In a terminal open the folder containing package.json and run

```sh
npm ci
npm start
```

Open the complete private link from the terminal. On an empty day choose **Try a sample roster** to add four fictional shifts to that date. Choose **Needs help** to find gaps. Edit a shift and add volunteers separated by commas. Delete examples individually or choose a new day. **Print roster** opens the whole day's schedule including aliases, even from the filtered view. Share printed copies only with intended recipients. Stop with Ctrl+C.

## Build, lint and test

```sh
npm run build
npm run lint
npm test
npm audit --omit=dev
```

Build checks the executable JavaScript. Fastify serves source assets directly. ESLint checks browser and server files. The Node test runner uses in-memory and temporary on-disk SQLite databases and HTTP injection. Smoke test by adding the sample on a blank date, then assigning a welcome desk helper to a new overlapping shift. Expect a conflict identifying the existing duty. Replace the alias with an unused one, save and refresh. Check open places, switch dates, return and delete the test shift.

## Configuration and architecture

Use shell environment variables as shown in .env.example. PORT defaults to 8712. DB_PATH defaults to data/crew.sqlite. To try a separate workspace on macOS or Linux run `DB_PATH=data/demo.sqlite npm start`. APP_TOKEN optionally takes a secret random URL-safe string of 32–128 characters. Otherwise it rotates on launch. The server reads the process environment directly.

Fastify hosts the three files in public and bounds bodies at 8 KiB. The rate limiter allows 180 requests/minute per IP. GET /health checks storage. Use GET /api/shifts?day=YYYY-MM-DD for coverage. POST /api/shifts creates and PUT /api/shifts/{id} replaces a shift with JSON like

```json
{"day":"2027-01-02","role":"Greeter","place":"Gate","start":"09:00","finish":"10:00","slots":3,"people":["Mika","Lee"]}
```

DELETE /api/shifts/{id} removes a shift with its assignments. POST /api/sample takes a day and refuses populated dates. roster.js applies 001.sql to new SQLite files. The backend serializes writes in immediate transactions, checks overlaps before replacement, rolls back conflicts and returns coverage from the resulting rows. Contiguous shifts are allowed. Counts measure places across shifts, so someone working twice fills two places.

## Limits

Use a single event calendar, one local time zone, same-day shifts and 1–40 places per shift. Split overnight work by date. Durations use wall-clock minutes. Use distinct aliases and consistent spelling. Case and common spacing variations match. Different spellings may bypass conflict checks. The coordinator manually records availability and communicates changes. The workspace has no public signups, reminders or contact directory. Keep names and private details off printed schedules by using aliases.

## Privacy and threat model

One trusted operator, one local workspace. The process listens only on 127.0.0.1. The private link carries a random bearer token in its fragment. The page moves it to tab session storage, clears the fragment and authenticates API calls by header. Reopen the latest terminal link after a restart. Protect terminal output, browser history and clipboard. Anyone with the link and access to the machine can read or change every record. Close the tab and stop the server to end access.

Host checks, same-origin requests, no cross-origin grants, a restrictive content security policy, text escaping, bounded inputs, throttling and parameterized SQL reduce exposure to hostile websites, injection and accidental overload. Logs record request metadata. SQLite is plaintext. Use a private OS account and encrypted disk, keep the database out of the source tree or in the ignored data folder, and back up with the process stopped. A compromised device, malicious extensions and users with filesystem access are outside this model. Work in one tab to avoid stale edits.

## Operating beyond a laptop

For managed use, first replace the startup link with expiring authenticated sessions, enforce workspace ownership on every query, add version checks, terminate TLS at a trusted proxy with strict origin and CSRF controls, and move secrets into a secret manager. Run under a restricted service account. Test restores and migration rollback, set retention limits and monitor error rates without request bodies. Review dependencies before each release.
