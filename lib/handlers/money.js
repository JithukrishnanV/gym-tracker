// lib/handlers/money.js — spending summary, balances and the loan balance log
const { db, localDate, num, getSettings } = require('../db');

// Spending excludes Plaid categories that move money around rather than spend it:
// TRANSFER_IN, TRANSFER_OUT (Zelle, Remitly, savings), LOAN_PAYMENTS (card and loan payments), INCOME.

function weekStart(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z');
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

async function summary(sql) {
  const today = localDate();
  const monthStart = today.slice(0, 8) + '01';
  const wk = weekStart(today);
  const sixAgo = new Date(monthStart + 'T12:00:00Z');
  sixAgo.setUTCMonth(sixAgo.getUTCMonth() - 5);
  const sixStart = sixAgo.toISOString().slice(0, 10);

  const [byCat, monthly, week, accounts, recent, loan, items, settings] = await Promise.all([
    sql`SELECT COALESCE(category, 'OTHER') AS category, SUM(amount) AS total, COUNT(*) AS n
        FROM transactions
        WHERE NOT removed AND date >= ${monthStart} AND COALESCE(category, '') NOT IN ('TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'INCOME')
        GROUP BY 1 ORDER BY 2 DESC`,
    sql`SELECT to_char(date_trunc('month', date), 'YYYY-MM') AS month, SUM(amount) AS total
        FROM transactions
        WHERE NOT removed AND date >= ${sixStart} AND COALESCE(category, '') NOT IN ('TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'INCOME')
        GROUP BY 1 ORDER BY 1`,
    sql`SELECT COALESCE(SUM(amount), 0) AS total FROM transactions
        WHERE NOT removed AND date >= ${wk} AND COALESCE(category, '') NOT IN ('TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'INCOME')`,
    sql`SELECT name, mask, type, subtype, current_balance, available_balance, updated_at FROM accounts ORDER BY type, name`,
    sql`SELECT date, COALESCE(merchant, name) AS name, amount, category, pending FROM transactions
        WHERE NOT removed ORDER BY date DESC, created_at DESC LIMIT 25`,
    sql`SELECT id, date, paid_inr, remaining_inr FROM loan_payments ORDER BY date DESC, id DESC LIMIT 24`,
    sql`SELECT institution, last_synced, needs_reauth, item_id FROM plaid_items ORDER BY created_at`,
    getSettings(sql),
  ]);

  const cash = accounts.filter(a => a.type === 'depository').reduce((s, a) => s + (num(a.current_balance) || 0), 0);
  const cardsOwed = accounts.filter(a => a.type === 'credit').reduce((s, a) => s + (num(a.current_balance) || 0), 0);
  const loanRemainingInr = loan.length ? num(loan[0].remaining_inr) : null;
  const rate = num(settings.usdInrRate);
  const loanUsd = loanRemainingInr !== null && rate ? loanRemainingInr / rate : null;

  return {
    today, monthStart, weekStart: wk,
    weeklyBudget: num(settings.weeklyBudget),
    weekSpent: num(week[0].total) || 0,
    byCategory: byCat.map(r => ({ category: r.category, total: num(r.total), n: Number(r.n) })),
    monthly: monthly.map(r => ({ month: r.month, total: num(r.total) })),
    accounts: accounts.map(a => ({ ...a, current_balance: num(a.current_balance), available_balance: num(a.available_balance) })),
    cash, cardsOwed,
    loan: {
      remainingInr: loanRemainingInr,
      originalInr: num(settings.loanOriginalInr),
      usdInrRate: rate,
      remainingUsd: loanUsd,
      paidTotalInr: loan.reduce((s, l) => s + (num(l.paid_inr) || 0), 0),
      payments: loan.map(l => ({ id: l.id, date: l.date, paidInr: num(l.paid_inr), remainingInr: num(l.remaining_inr) })),
    },
    emergencyGoalUsd: num(settings.emergencyGoalUsd) || 18000,
    netWorth: cash - cardsOwed - (loanUsd || 0),
    recent: recent.map(t => ({ ...t, amount: num(t.amount) })),
    items,
  };
}

const handler = async (req, res, sub) => {
  const sql = db();

  if (sub === 'summary' && req.method === 'GET') return res.json(await summary(sql));

  // Log a loan payment in rupees: how much was paid and what is left.
  if (sub === 'loan' && req.method === 'POST') {
    const { date, paid_inr, remaining_inr } = req.body || {};
    const paid = num(paid_inr), left = num(remaining_inr);
    if (left === null || left < 0) return res.status(400).json({ error: 'remaining_inr required' });
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : localDate();
    await sql`INSERT INTO loan_payments (date, paid_inr, remaining_inr) VALUES (${d}, ${paid || 0}, ${left})`;
    return res.json({ ok: true });
  }

  if (sub === 'loan' && req.method === 'DELETE') {
    const id = parseInt(req.query.id);
    await sql`DELETE FROM loan_payments WHERE id = ${id}`;
    return res.json({ ok: true });
  }

  return res.status(404).json({ error: 'Not found' });
};

handler.summary = summary;
handler.weekStart = weekStart;
module.exports = handler;
