// api/init.js
// Run this ONCE after deploying: visit https://your-app.vercel.app/api/init
const { neon } = require('@neondatabase/serverless');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method !== 'GET') return res.status(405).end();

  const sql = neon(process.env.DATABASE_URL);

  try {
    await sql`
      CREATE TABLE IF NOT EXISTS body_weight_logs (
        id          SERIAL PRIMARY KEY,
        date        DATE NOT NULL,
        weight_lb   NUMERIC(5,1) NOT NULL,
        notes       TEXT,
        created_at  TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS activity_logs (
        id               SERIAL PRIMARY KEY,
        date             DATE NOT NULL,
        activity_type    VARCHAR(50) NOT NULL,
        duration_minutes INTEGER,
        notes            TEXT,
        created_at       TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS workout_logs (
        id          SERIAL PRIMARY KEY,
        date        DATE NOT NULL,
        day_type    VARCHAR(10),
        set_type    CHAR(1),
        exercise    VARCHAR(200) NOT NULL,
        set_number  INTEGER NOT NULL,
        reps        INTEGER,
        weight      NUMERIC(6,2),
        notes       TEXT,
        created_at  TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS meal_logs (
        id             SERIAL PRIMARY KEY,
        date           DATE NOT NULL,
        meal_type      VARCHAR(50) NOT NULL,
        option_chosen  CHAR(1),
        notes          TEXT,
        created_at     TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS daily_notes (
        id         SERIAL PRIMARY KEY,
        date       DATE NOT NULL UNIQUE,
        notes      TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS sleep_logs (
        id           SERIAL PRIMARY KEY,
        date         DATE NOT NULL UNIQUE,
        hours_slept  NUMERIC(4,1),
        bedtime      VARCHAR(10),
        waketime     VARCHAR(10),
        created_at   TIMESTAMPTZ DEFAULT NOW(),
        updated_at   TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS food_logs (
        id           SERIAL PRIMARY KEY,
        date         DATE NOT NULL,
        meal_timing  VARCHAR(20) NOT NULL,
        food_item    VARCHAR(200) NOT NULL,
        calories     INTEGER DEFAULT 0,
        protein      INTEGER DEFAULT 0,
        carbs        INTEGER DEFAULT 0,
        fats         INTEGER DEFAULT 0,
        created_at   TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE(date, meal_timing, food_item)
      )`;

    // Indexes
    await sql`CREATE INDEX IF NOT EXISTS idx_workout_exercise ON workout_logs(exercise, date DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_workout_date    ON workout_logs(date)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_weight_date     ON body_weight_logs(date DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_activity_date   ON activity_logs(date DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_food_date       ON food_logs(date)`;

    await sql`CREATE INDEX IF NOT EXISTS idx_sleep_date ON sleep_logs(date DESC)`;

    await sql`
      CREATE TABLE IF NOT EXISTS routine_logs (
        id           SERIAL PRIMARY KEY,
        date         DATE NOT NULL UNIQUE,
        piano_mins   INTEGER NOT NULL DEFAULT 0,
        reading_mins INTEGER NOT NULL DEFAULT 0,
        early_wakeup BOOLEAN NOT NULL DEFAULT false,
        morning_walk BOOLEAN NOT NULL DEFAULT false,
        study_hours  NUMERIC(4,1) NOT NULL DEFAULT 0,
        supplements  BOOLEAN NOT NULL DEFAULT false,
        total_score  INTEGER NOT NULL DEFAULT 0,
        created_at   TIMESTAMPTZ DEFAULT NOW(),
        updated_at   TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`CREATE INDEX IF NOT EXISTS idx_routine_date ON routine_logs(date DESC)`;

    // ── Life tracker additions ──
    await sql`
      CREATE TABLE IF NOT EXISTS app_settings (
        key        VARCHAR(50) PRIMARY KEY,
        value      JSONB,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS plaid_items (
        item_id          VARCHAR(100) PRIMARY KEY,
        institution      VARCHAR(100),
        access_token_enc TEXT NOT NULL,
        cursor           TEXT,
        last_synced      TIMESTAMPTZ,
        needs_reauth     BOOLEAN NOT NULL DEFAULT false,
        created_at       TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS accounts (
        account_id        VARCHAR(100) PRIMARY KEY,
        item_id           VARCHAR(100) NOT NULL,
        name              VARCHAR(200),
        mask              VARCHAR(10),
        type              VARCHAR(30),
        subtype           VARCHAR(50),
        current_balance   NUMERIC(12,2),
        available_balance NUMERIC(12,2),
        updated_at        TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS transactions (
        transaction_id    VARCHAR(100) PRIMARY KEY,
        item_id           VARCHAR(100) NOT NULL,
        account_id        VARCHAR(100),
        date              DATE NOT NULL,
        name              VARCHAR(300),
        merchant          VARCHAR(200),
        amount            NUMERIC(12,2) NOT NULL,
        category          VARCHAR(60),
        category_detailed VARCHAR(100),
        pending           BOOLEAN NOT NULL DEFAULT false,
        removed           BOOLEAN NOT NULL DEFAULT false,
        created_at        TIMESTAMPTZ DEFAULT NOW()
      )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date DESC)`;

    await sql`
      CREATE TABLE IF NOT EXISTS loan_logs (
        date        DATE PRIMARY KEY,
        balance_usd NUMERIC(12,2) NOT NULL,
        created_at  TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS health_daily (
        date        DATE PRIMARY KEY,
        steps       INTEGER,
        sleep_hours NUMERIC(4,1),
        resting_hr  NUMERIC(5,1),
        hrv_ms      NUMERIC(6,1),
        active_kcal INTEGER,
        weight_lb   NUMERIC(5,1),
        updated_at  TIMESTAMPTZ DEFAULT NOW()
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS screen_time_weekly (
        week_start  DATE PRIMARY KEY,
        avg_minutes INTEGER NOT NULL
      )`;

    await sql`
      CREATE TABLE IF NOT EXISTS ai_reviews (
        id         SERIAL PRIMARY KEY,
        week_start DATE,
        summary    JSONB,
        content    TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`;

    // ── Daybook additions ──
    await sql`
      CREATE TABLE IF NOT EXISTS lists (
        id          SERIAL PRIMARY KEY,
        name        VARCHAR(60) NOT NULL,
        goal        VARCHAR(200),
        target_date DATE,
        position    INTEGER NOT NULL DEFAULT 0,
        created_at  TIMESTAMPTZ DEFAULT NOW()
      )`;
    await sql`
      CREATE TABLE IF NOT EXISTS list_items (
        id         SERIAL PRIMARY KEY,
        list_id    INTEGER NOT NULL,
        text       VARCHAR(200) NOT NULL,
        done       BOOLEAN NOT NULL DEFAULT false,
        done_at    TIMESTAMPTZ,
        position   INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_list_items_list ON list_items(list_id)`;
    await sql`
      CREATE TABLE IF NOT EXISTS weekly_notes (
        week_start    DATE PRIMARY KEY,
        saturday_plan VARCHAR(300),
        best_moment   VARCHAR(300),
        updated_at    TIMESTAMPTZ DEFAULT NOW()
      )`;
    await sql`
      CREATE TABLE IF NOT EXISTS loan_payments (
        id            SERIAL PRIMARY KEY,
        date          DATE NOT NULL,
        paid_inr      NUMERIC(14,2) NOT NULL DEFAULT 0,
        remaining_inr NUMERIC(14,2) NOT NULL,
        created_at    TIMESTAMPTZ DEFAULT NOW()
      )`;

    // Starter lists from the 2027 plan, only on a fresh database.
    const existing = await sql`SELECT COUNT(*)::int AS n FROM lists`;
    if (existing[0].n === 0) {
      const seed = [
        { name: 'Piano', goal: 'Learn one piece I love by the end of February', target: '2027-02-28',
          items: ['Buy a used 88-key weighted digital piano (up to ~$450)', 'Pick one piece to learn', 'Play 20 minutes after 8pm, before the phone'] },
        { name: 'Spanish', goal: 'Weekly class plus one conversation a week, from July', target: '2027-07-01',
          items: ['Choose a weekly class', 'Find a conversation partner'] },
        { name: 'Tax return', goal: 'File the 2026 nonresident return (1040-NR)', target: '2027-04-15',
          items: ['Get the Meta W-2', 'Get the Hubspire tax form', 'Check whether the $12k relocation payment is on the W-2',
                  'Book a preparer who handles nonresident returns', 'File the return', 'Pay any tax owed'] },
      ];
      for (let i = 0; i < seed.length; i++) {
        const l = seed[i];
        const row = await sql`INSERT INTO lists (name, goal, target_date, position) VALUES (${l.name}, ${l.goal}, ${l.target}, ${i + 1}) RETURNING id`;
        for (let j = 0; j < l.items.length; j++) {
          await sql`INSERT INTO list_items (list_id, text, position) VALUES (${row[0].id}, ${l.items[j]}, ${j + 1})`;
        }
      }
    }

    return res.json({
      success: true,
      message: '✅ Database initialised! All tables + indexes created. You can now use the app.'
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};
