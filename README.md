# F1 by Lap · RACE WEEK

Standalone RACE WEEK page (live timing from OpenF1 and F1 Live Timing), split out of the Vite rewrite of F1 by Lap.

## Hosting (Cloudflare Workers, free plan)

The dashboard's Git integration builds and deploys on every push:

- Build command: `npm run build` (env `NODE_VERSION=22`)
- Deploy command: `npx wrangler deploy` (the older `npx wrangler deploy --assets=./dist --name=f1-race-week --compatibility-date=2025-12-01` also works, because the rest comes from `wrangler.jsonc`)

`wrangler.jsonc` serves `dist/` as static files and runs the Worker only for `/api/*`.

## Server-side session recorder

`worker/` adds a recorder so a session is kept even when nobody has the page open:

- A cron trigger (every 5 minutes) wakes one Durable Object (`LiveRecorder`, SQLite storage, available on the Workers Free plan).
- From 10 minutes before each scheduled session until it ends, it subscribes to the official live timing feed and stores the raw messages every 10 seconds.
- Records follow the page's retention rule: kept until 23:59 KST on the 14th day after the race, then deleted.
- Only sessions in `src/calendar-sessions.js` are recorded, so fill in `sessionSchedule2027` before the 2027 season.

API (GET only):

- `/api/race-week/status`: recorder state, stored sessions and a short log. Add `?probe=1` to test, at most once a minute, whether Cloudflare can reach the live timing feed.
- `/api/race-week/sessions`: stored sessions.
- `/api/race-week/records?session=<session id>&before=<ms>`: stored messages for one session.

The page asks for these records when you open a session it has not recorded itself, or when you join a session late, and replays them in a Web Worker.

Local check: `npm run build && npx wrangler dev --test-scheduled`, then open `/cdn-cgi/handler/scheduled` to run the cron once.
`.dev.vars` may set `LIVE_HUB` (a mock feed URL) and `RECORDER_FORCE_SESSION` (a session id to record regardless of time).

## Secret-link access

The whole site (pages and `/api/*`) is only visible to people who have the secret link
`https://f1-race-week.racesession.workers.dev/?key=<ACCESS_KEY>`. Opening it sets a one-year cookie;
without the link or cookie every path returns 404. `ACCESS_KEY` is a Worker **secret** set in the
Cloudflare dashboard (Settings → Variables and Secrets), never committed, because this repo is public.
If the secret is missing, the site stays open. The cron recorder is not affected.
