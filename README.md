# Daybook

A personal daily log: whether you worked out, daily weight, goal lists (piano, Spanish, tax return and any you add), a paycheck countdown, the education loan in rupees, money synced from your bank through Plaid, a food log, weekly notes and an AI weekly check-in. Single user, hosted on Vercel with a Neon Postgres database.

## Screens

- **Today:** worked-out chips and a 7-day strip, weight entry with a warning when today's is missing, tiles for payday, the tax deadline and the loan, Saturday's plan and the best moment of the week, goal progress, and the weekly check-in with screen time.
- **Lists:** goal lists with an optional target and target date, items you add and check off, and the history of best moments.
- **Money:** balances, this week's spending against a budget, the rupee loan (log what you paid and what's left), emergency fund progress, spending by category and by month, accounts and recent transactions.
- **Food:** a simple daily log by meal with calorie and protein totals, a 14-day calorie chart, and quick re-add of recent foods.
- **Insights:** plain-rule findings (what needs attention, what's going well) on weight, workouts, food, spending, the loan, goals and the weekend, plus trend charts. Computed from your own data; no AI and no cost.

All API routes need sign-in and go through one serverless function (`api/index.js`); handlers live in `lib/handlers/`. After updating, open `/api/init` once: it adds new tables and seeds the Piano, Spanish and Tax return lists on a fresh database. Older tables (workouts, routine, sleep) are kept, so no data is deleted.

## Daily weight reminder

The app warns you on Today when the day's weight is missing. For a phone notification, add a repeating iPhone Reminder ("Log weight", every day at 8:00) with the app's URL in the reminder's URL field, or add Daybook to your Home Screen (Share → Add to Home Screen) so it opens like an app.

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

Build a Shortcut named **Send health to Daybook** (action names can differ slightly between iOS versions):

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

Runs only when you tap **Generate**. It calls the Anthropic API, which is billed per use (it needs API credits), so there is no automatic weekly run. The Insights tab is the free alternative: it works everything out from your own data. Only weekly totals and averages are sent to the model, never raw transactions. `GET /api/review/preview` shows exactly what would be sent. Set **This quarter's focus** in ⚙️ so the suggestion matches your priorities.

## Tests

```
npm test
```
