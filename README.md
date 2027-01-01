# TRACKR — personal life tracker

Gym, diet and routine tracking, plus money (bank sync through Plaid), Apple Health data from an iPhone Shortcut, weekly screen time, and an AI weekly check-in. Single user, hosted on Vercel with a Neon Postgres database.

## What changed in this version

- **Sign-in required.** Every API route now needs a session cookie (password login). Before this, anyone with the URL could read and change the data.
- **One serverless function.** All routes go through `api/index.js`; handlers live in `api/_lib/handlers/`. The Hobby plan allows 12 functions per deployment and the app was already at 11.
- **Local dates.** Dates were computed in UTC, so anything logged after 4pm Pacific landed on the next day. They now use the phone's local date.
- **Football days are a setting** (default Tue, Thu, Sun), and Ride and Hike are new activity types.
- **Money tab:** balances, this week's spending against a budget, spending by category and by month, recent transactions, and an education-loan balance log.
- **Weekly check-in** on Home, written by Claude every Thursday evening or on demand, with a weekly screen-time entry.

## Environment variables (Vercel → Project → Settings → Environment Variables)

| Name | What it is | How to make one |
| --- | --- | --- |
| `DATABASE_URL` | Neon connection string | already set |
| `APP_PASSWORD` | the password you sign in with | pick a long one |
| `SESSION_SECRET` | signs the session cookie, 32+ characters | `openssl rand -base64 48` |
| `ENCRYPTION_KEY` | encrypts Plaid access tokens in the database | `openssl rand -base64 32` |
| `INGEST_TOKEN` | lets the iPhone Shortcut post health data | `openssl rand -hex 24` |
| `CRON_SECRET` | Vercel sends it to the scheduled jobs | `openssl rand -hex 24` |
| `PLAID_CLIENT_ID`, `PLAID_SECRET` | from the Plaid dashboard | see below |
| `PLAID_ENV` | `sandbox` to test, `production` for real accounts | |
| `ANTHROPIC_API_KEY` | for the weekly check-in | console.anthropic.com |
| `AI_MODEL` | optional, default `claude-sonnet-5-5` | |
| `APP_TZ` | optional, default `America/Los_Angeles` | |

After setting them, redeploy, sign in, then open `/api/init` once to create the new tables.

## Plaid (bank and card sync)

1. Create an account at dashboard.plaid.com and apply for the free **Trial** plan (US only, up to 10 connected institutions).
2. Start with `PLAID_ENV=sandbox` and the sandbox secret. In Plaid Link, use `user_good` / `pass_good` to test.
3. Switch to `PLAID_ENV=production` with the production secret, then connect Chase and Discover from the Money tab.
4. Transactions sync daily at 13:00 UTC and whenever you tap **Sync**. If a bank asks you to sign in again, the Money tab shows a Reconnect link.

Access tokens are stored encrypted (AES-256-GCM). Spending totals leave out transfers (Zelle, Remitly, savings moves), card and loan payments, and income, so rent paid by Zelle isn't counted.

## Apple Health (and Whoop) through an iPhone Shortcut

If Apple Health is turned on in the Whoop app's integrations, Whoop's sleep and heart data reach Apple Health, and this one Shortcut covers both.

Build a Shortcut named **Send health to TRACKR** (action names can differ slightly between iOS versions):

1. **Find Health Samples** where Type is *Steps* and Start Date is *today*. Then **Calculate Statistics** → *Sum*. Save it as `steps`.
2. **Find Health Samples** where Type is *Sleep Analysis* and Start Date is *in the last 1 day*. Add up the asleep durations in hours and save it as `sleep_hours`.
3. **Find Health Samples** of *Resting Heart Rate*, sorted latest first, limit 1. Save it as `resting_hr`.
4. **Find Health Samples** of *Heart Rate Variability* from today. Take the *Average* and save it as `hrv_ms`.
5. **Find Health Samples** of *Weight*, latest first, limit 1, in pounds. Save it as `weight_lb`.
6. **Get Contents of URL**:
   - URL: `https://<your-app>.vercel.app/api/health/ingest`
   - Method: POST
   - Headers: `Authorization` = `Bearer <INGEST_TOKEN>`, `Content-Type` = `application/json`
   - Request Body: JSON with keys `steps`, `sleep_hours`, `resting_hr`, `hrv_ms`, `weight_lb`, each set to the matching variable. Leave out `date` and today is used.

Then in Shortcuts → Automation, add a **Time of Day** automation (for example 9:00 each morning) that runs the Shortcut immediately. Sleep and weight also fill the existing sleep and weight logs on days with no manual entry.

## Screen Time

Apple has no Screen Time API. Each week, type the daily average from Settings → Screen Time into the box on Home.

## Weekly check-in

Runs Fridays at 03:00 UTC (Thursday evening in California) and whenever you tap **Generate**. Only weekly totals and averages are sent to the model, never raw transactions. `GET /api/review/preview` shows exactly what would be sent. Set **This quarter's focus** in ⚙️ so the suggestion matches your priorities.

## Tests

```
npm test
```
