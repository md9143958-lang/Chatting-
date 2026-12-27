# STRANGER CONNECT

Anonymous 18+ one-to-one text chat. Voice and video are switched off in the app (the call code remains but has no page). React + TypeScript, Tailwind, Supabase, WebRTC.

## Status: read this first

**Tested locally**
- 52 database checks on real PostgreSQL 16: matching (including 10 users at once), blocking, filters, spam, suspensions, RLS, admin permissions, cleanup, deletion.
- 22 browser flows with two Chromium users and fake camera/mic: gate, text, voice, video (real WebRTC on one machine), block, report, settings, admin.
- TURN function: credential format and access refusal (with mocks).

**Not tested: do these before calling it production-ready**
- A real Supabase project. Tests replace Auth, Realtime and the API with `tests/supabase-shim.ts` and `tests/server.ts`.
- `npm install` and a build with the real `@supabase/supabase-js`. There is no lockfile yet.
- `npm run typecheck` with real React and Supabase types.
- Email sign-in links, CAPTCHA, `pg_cron`, deployment.
- A TURN server, and calls between different networks.
- iPhone Safari, Android devices, Firefox, PWA install and offline, load.

## 1. Keys and settings

| Value | Where it comes from | Where it goes | Secret? |
|---|---|---|---|
| `VITE_SUPABASE_URL` | Supabase project settings | `.env` / host | No |
| `VITE_SUPABASE_ANON_KEY` | anon or publishable key | `.env` / host | No (RLS protects data) |
| `SITE_URL` | your domain | `.env` / host | No |
| `VITE_STUN_URLS` | default is Google STUN | `.env` / host | No |
| `VITE_TURNSTILE_SITE_KEY` | Cloudflare Turnstile (recommended) | `.env` / host | No |
| Turnstile secret key | Cloudflare | Supabase Auth settings | **Yes** |
| `VITE_CONTACT_EMAIL` | your abuse/contact address | `.env` / host | No |
| `TURN_URLS`, `TURN_SECRET`, `ALLOWED_ORIGIN` | your TURN server and domain | Supabase function secrets | **Yes** (secret) |
| SMTP login | an email provider | Supabase Auth settings | **Yes** |

Never put the `service_role` / secret API key in this app. It is not needed.

## 2. Supabase

1. Create a new project.
2. SQL Editor: run `supabase/migrations/001_init.sql` once (or `supabase link` then `supabase db push`).
3. Auth providers: enable **Anonymous sign-ins** and **Email**.
4. Auth URL configuration: set Site URL to your domain and add `https://YOUR-DOMAIN/profile` as a redirect URL.
5. Auth: add custom SMTP (the built-in sender is for testing only).
6. Auth: enable CAPTCHA with Turnstile, and set the site key in `.env`. Anonymous sign-ins are also rate limited per IP (30 per hour by default).
7. Realtime settings: **turn off "Allow public access"** so only private channels work.
8. Check that `pg_cron` jobs exist: `select * from cron.job;` should list `sc-cleanup` and `sc-retention`. If not, enable the extension and re-run the last block of the migration.
9. Deploy the TURN function:

```bash
supabase functions deploy turn-credentials
supabase secrets set TURN_URLS="turn:turn.example.com:3478,turns:turn.example.com:5349" \
  TURN_SECRET="a-long-random-string" ALLOWED_ORIGIN="https://YOUR-DOMAIN"
```

### First admin
Sign in once with email on your site, copy the ID from `/profile`, then run in the SQL Editor:

```sql
insert into public.user_roles values ('PASTE-USER-ID', 'admin');  -- or 'moderator'
```

Reload, and open `/admin`. Guest sessions can never use admin functions. Turn on MFA for your Supabase account.

## 3. TURN server (coturn)

Without TURN, some calls fail (common on mobile and office networks). On a VPS with a public IP, `apt install coturn`, then `/etc/turnserver.conf`:

```
listening-port=3478
tls-listening-port=5349
realm=turn.example.com
use-auth-secret
static-auth-secret=THE-SAME-VALUE-AS-TURN_SECRET
cert=/etc/letsencrypt/live/turn.example.com/fullchain.pem
pkey=/etc/letsencrypt/live/turn.example.com/privkey.pem
min-port=49152
max-port=65535
no-cli
no-multicast-peers
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
```

Open TCP/UDP 3478 and 5349 and UDP 49152-65535. Relayed video uses your bandwidth.
A managed TURN service with its own credential API would need a change in the edge function.

## 4. Build and deploy

```bash
cp .env.example .env     # fill in
npm install
npm run typecheck
npm run build            # output in dist/
npm run preview          # http://localhost:4173 (needs Bun)
```

- **Vercel:** import the repo, add the variables. `vercel.json` is included.
- **Netlify / Cloudflare Pages:** build `npm run build`, publish `dist`. `_redirects` is included; add the security headers from `vercel.json` in the host's settings.

HTTPS is required for camera, microphone and PWA.

## 5. Acceptance test on the live site
Use two devices on **different networks** (one on mobile data):
text both ways; typing indicator; voice; video; Next; End; block (no rematch for that pair); report; admin suspend; email link; delete account; install as app. After a block, use Unblock in Settings to test the pair again. The same two users are not rematched for 60 seconds (`app_config.rematch_cooldown_seconds`).

To check TURN is working, look in `chrome://webrtc-internals` for a `relay` candidate.

## 6. Safety limits before public launch
- **Age:** 18+ is self-declared. A child can lie. Consider a real age-assurance provider.
- **Video and voice are not automatically moderated.** Remote video starts blurred and muted, and users can report, but nothing detects nudity. Consider an on-device or vendor classifier.
- **Text filter is basic.** It is a short word list (`blocked_terms` table) plus link and phone patterns. Extend it, especially for Bangla.
- **Ban evasion:** a suspended guest can clear the browser and return. CAPTCHA only slows this.
- **Report abuse:** three reporters trigger a 24-hour hold, which a coordinated group could misuse. Review reports daily.
- **Law:** Privacy and Terms pages are starting templates. Get legal advice for your markets (online safety, data protection, child protection and mandatory reporting). Set up a process for urgent cases and law-enforcement contact.

## 7. Extending
- New language: copy `src/lib/en.ts`, translate, register it in `src/lib/i18n.ts`. The admin dashboard is English only.
- Capacity: matching runs one at a time in the database and clients poll every 1.5 to 5 seconds. Load test and check your Supabase plan's Realtime limits before a large launch.

## Running the local tests
Needs PostgreSQL 16 server binaries (`/usr/lib/postgresql/16/bin`), Bun, Python Playwright with Chromium, and `npm install`.

```bash
npm run test:db
bun tests/turn.test.ts
npm run test:e2e
```
