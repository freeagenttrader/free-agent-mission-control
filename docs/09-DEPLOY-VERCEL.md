# Deploy Free Agent Mission Control — Supabase + Vercel

This is the full go-live runbook. Order matters: **Supabase first** (database + edge
functions), **Vercel second** (frontend), **TradingView last** (points at the deployed
webhook). Plan ~30–45 minutes the first time.

Everything below uses the project folder on your Desktop:
`free-agent-mission-control-v3/free-agent-mission-control`. Run commands from inside that
folder.

---

## 0. Prerequisites (one time)

- A GitHub account (Vercel deploys from a Git repo).
- Node.js 18+ installed (`node -v` to check).
- A Supabase account (free tier is fine to start): https://supabase.com
- A Vercel account (free/Hobby tier is fine): https://vercel.com
- Install the Supabase CLI:
  ```bash
  npm install -g supabase
  supabase --version
  ```

---

## 1. Push the code to GitHub

```bash
cd path/to/free-agent-mission-control-v3/free-agent-mission-control
git init
git add .
git commit -m "Free Agent Mission Control"
```
Create an empty repo on GitHub (e.g. `free-agent-mission-control`), then:
```bash
git remote add origin https://github.com/YOUR_USERNAME/free-agent-mission-control.git
git branch -M main
git push -u origin main
```

> A `.gitignore` is already included so `node_modules`, `.next`, and `.env` are not pushed.

---

## 2. Create the Supabase project

1. Supabase dashboard → **New project**. Pick a name, a strong database password (save it),
   and a region close to you. Wait ~2 minutes for it to provision.
2. Go to **Project Settings → API** and copy these three values — you'll need them:
   - **Project URL** (e.g. `https://abcdxyz.supabase.co`)
   - **anon public key**
   - **service_role key** (secret — backend only, never in the frontend)
3. Note your **project ref** — it's the `abcdxyz` part of the URL (also in Settings → General).

---

## 3. Apply the database schema

Link the CLI to your project and push all migrations (0001 → 0004):
```bash
supabase login                     # opens a browser to authorize
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```
This creates every table, index, RLS policy, the signup trigger, and seeds plans + legal
documents. If it asks about migration history on a fresh project, confirm.

**Enable scheduled jobs** (delayed-signal re-fire, expiry, paper auto-close, order polling).
In the Supabase dashboard → **SQL Editor**, run:
```sql
insert into internal_config (key, value) values
 ('functions_base_url', 'https://YOUR_PROJECT_REF.supabase.co/functions/v1'),
 ('service_role_key',   'YOUR_SERVICE_ROLE_KEY')
on conflict (key) do update set value = excluded.value;
```
(Migration 0002 already scheduled the cron job that reads these values.)

---

## 4. Set edge-function secrets

Generate an encryption key for broker/provider credentials:
```bash
openssl rand -hex 32          # copy the 64-char output
```
(No openssl? Use: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)

Set the secrets (start in mock/demo mode — free, no external accounts needed):
```bash
supabase secrets set \
  CREDENTIALS_ENCRYPTION_KEY=PASTE_64_CHAR_HEX \
  APP_ORIGIN=https://YOUR-APP.vercel.app \
  MARKET_DATA_PROVIDER=mock \
  NEWS_PROVIDER=mock \
  ECON_PROVIDER=mock \
  INSIDER_PROVIDER=mock \
  AI_PROVIDER=mock
```
> `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are injected
> automatically by the Supabase runtime — you do NOT set those yourself.
> You can set `APP_ORIGIN` to a placeholder now and update it after Vercel gives you a URL
> (step 7), then redeploy functions.

---

## 5. Deploy the edge functions

The webhook and NT8 bridge authenticate by their own secret/token, so they must skip Supabase
JWT verification:
```bash
supabase functions deploy tradingview-webhook --no-verify-jwt
supabase functions deploy nt8-bridge --no-verify-jwt
supabase functions deploy process-signal trade-decision admin-actions scheduled-tasks
```
Confirm they're live: Supabase dashboard → **Edge Functions** should list all six.

---

## 6. Deploy the frontend to Vercel

1. Vercel → **Add New → Project** → import your GitHub repo.
2. Framework preset: **Next.js** (auto-detected). Leave build settings default
   (`npm run build`, output handled automatically).
3. Add **Environment Variables** (Production + Preview):
   | Name | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | your Project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | your anon public key |
   | `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | (optional; leave blank until step 9) |
4. Click **Deploy**. In ~2 minutes you get a URL like `https://free-agent-mission-control.vercel.app`.

---

## 7. Point Supabase at the real frontend URL

Now that you have the Vercel URL:
```bash
supabase secrets set APP_ORIGIN=https://YOUR-APP.vercel.app
supabase functions deploy trade-decision admin-actions
```
Also add the URL to Supabase **Authentication → URL Configuration**:
- Site URL: `https://YOUR-APP.vercel.app`
- Redirect URLs: add `https://YOUR-APP.vercel.app/**` (so magic-link + password reset return
  correctly).

---

## 8. Make yourself the admin

Sign up once through the live app (`https://YOUR-APP.vercel.app/signup`). Then in Supabase
**SQL Editor**:
```sql
update profiles set role = 'admin', status = 'approved'
where email = 'you@example.com';
```
Refresh the app — you now have the Admin Console and can approve other users from the UI.

---

## 9. (Optional) Turn on real providers, AI, push, and email

Do these only when you're ready to leave demo mode. Each is independent.

**Market data / insider (Finnhub is free-tier + SEC EDGAR is free):**
```bash
supabase secrets set MARKET_DATA_PROVIDER=finnhub FINNHUB_API_KEY=your_key \
  NEWS_PROVIDER=finnhub ECON_PROVIDER=finnhub INSIDER_PROVIDER=sec_edgar
supabase functions deploy process-signal
```

**Luna AI (pick one):**
```bash
supabase secrets set AI_PROVIDER=claude CLAUDE_API_KEY=your_key
# or AI_PROVIDER=openai OPENAI_API_KEY=... / AI_PROVIDER=gemini GEMINI_API_KEY=...
supabase functions deploy process-signal
```

**Browser push (VAPID):**
```bash
npx web-push generate-vapid-keys        # prints a public + private key
supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:you@domain.com
supabase functions deploy process-signal scheduled-tasks nt8-bridge trade-decision
```
Then add `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (the public key) in Vercel env vars and redeploy the
frontend (Vercel → Deployments → Redeploy).

**Email alerts (Resend):**
```bash
supabase secrets set RESEND_API_KEY=your_key "EMAIL_FROM=Mission Control <alerts@yourdomain.com>"
supabase functions deploy process-signal scheduled-tasks trade-decision admin-actions
```
Without a Resend key, email stays in safe mock/log mode.

---

## 10. Connect TradingView

In the live app → **TradingView** page → copy your private webhook URL (it looks like
`https://YOUR_PROJECT_REF.supabase.co/functions/v1/tradingview-webhook/YOUR_SECRET`).
In TradingView: create an alert → **Notifications → Webhook URL** → paste it → put a JSON
template (shown on the page) in the **Message** box → save. Press **Send test alert** in the app
to confirm the round trip.

---

## Smoke test (do this right after deploy)

1. Sign up → land on pending screen → approve yourself (step 8) → dashboard loads.
2. Dashboard → **Launch Demo Mode** → six signals appear, scored and Luna-briefed.
3. Open a signal → **Paper Trade** → it fills; Performance page updates.
4. **TradingView** → Send test alert → ACCEPTED row appears in the webhook log.
5. **Risk Rules** → change a preset → Save → toast + timestamp.
6. **Admin Console → Live Approvals** → the readiness grid renders.
7. (If push enabled) **Profile → Notifications → Send test notification** → browser alert.

---

## Custom domain (optional)

Vercel → Project → **Settings → Domains** → add `app.freeagenttrader.com` (or similar) and
follow the DNS instructions. Then update `APP_ORIGIN` (step 7) and the Supabase Auth Site/
Redirect URLs to the custom domain and redeploy the two functions.

---

## Ongoing deploys

Push to `main` → Vercel auto-builds and deploys the frontend. For backend changes:
```bash
supabase db push                                  # new migrations
supabase functions deploy <function-name>         # changed functions
```

## Cost note
Everything above runs on **free tiers** (Supabase + Vercel Hobby) for early users and demos.
Mock providers cost $0. You only incur cost when you switch on paid data/AI providers or exceed
free-tier limits — the Admin → Usage & Cost tab tracks provider and AI usage so there are no
surprises.

## Before charging real customers
The legal documents are marked **Draft — pending attorney review**. Have counsel review the
terms and risk disclosures, and confirm your compliance posture (this is decision-support
software, not a broker-dealer or adviser) before enabling live trading for paying users.

## Before you deploy: one build check
From the project folder, run `npx tsc --noEmit` and `npm run build` once locally. If anything
errors, fix it (or send it to me) before pushing — Vercel runs the same build and will fail the
deploy on a type error. This catches issues early instead of in the cloud.
