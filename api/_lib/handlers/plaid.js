// api/_lib/handlers/plaid.js — connect bank accounts and sync transactions and balances
const { db } = require('../db');
const { plaid } = require('../plaid');
const { encrypt, decrypt } = require('../crypto');

async function syncItem(sql, item) {
  const accessToken = decrypt(item.access_token_enc);
  let cursor = item.cursor || undefined;
  let added = 0, modified = 0, removed = 0, hasMore = true;

  while (hasMore) {
    const page = await plaid('/transactions/sync', { access_token: accessToken, cursor, count: 500 });
    for (const t of [...page.added, ...page.modified]) {
      const cat = t.personal_finance_category || {};
      await sql`
        INSERT INTO transactions (transaction_id, item_id, account_id, date, name, merchant, amount, category, category_detailed, pending, removed)
        VALUES (${t.transaction_id}, ${item.item_id}, ${t.account_id}, ${t.date}, ${t.name}, ${t.merchant_name || null},
                ${t.amount}, ${cat.primary || null}, ${cat.detailed || null}, ${!!t.pending}, false)
        ON CONFLICT (transaction_id) DO UPDATE SET
          date = EXCLUDED.date, name = EXCLUDED.name, merchant = EXCLUDED.merchant, amount = EXCLUDED.amount,
          category = EXCLUDED.category, category_detailed = EXCLUDED.category_detailed,
          pending = EXCLUDED.pending, removed = false`;
    }
    for (const t of page.removed) {
      await sql`UPDATE transactions SET removed = true WHERE transaction_id = ${t.transaction_id}`;
    }
    added += page.added.length; modified += page.modified.length; removed += page.removed.length;
    cursor = page.next_cursor;
    hasMore = page.has_more;
  }

  const acc = await plaid('/accounts/get', { access_token: accessToken });
  for (const a of acc.accounts) {
    await sql`
      INSERT INTO accounts (account_id, item_id, name, mask, type, subtype, current_balance, available_balance, updated_at)
      VALUES (${a.account_id}, ${item.item_id}, ${a.name}, ${a.mask}, ${a.type}, ${a.subtype},
              ${a.balances.current}, ${a.balances.available}, NOW())
      ON CONFLICT (account_id) DO UPDATE SET
        name = EXCLUDED.name, current_balance = EXCLUDED.current_balance,
        available_balance = EXCLUDED.available_balance, updated_at = NOW()`;
  }

  await sql`UPDATE plaid_items SET cursor = ${cursor}, last_synced = NOW(), needs_reauth = false WHERE item_id = ${item.item_id}`;
  return { added, modified, removed };
}

async function syncAll(sql) {
  const items = await sql`SELECT * FROM plaid_items`;
  const results = [];
  for (const item of items) {
    try {
      results.push({ institution: item.institution, ...(await syncItem(sql, item)) });
    } catch (e) {
      if (e.plaidCode === 'ITEM_LOGIN_REQUIRED') {
        await sql`UPDATE plaid_items SET needs_reauth = true WHERE item_id = ${item.item_id}`;
      }
      results.push({ institution: item.institution, error: e.plaidCode || e.message });
    }
  }
  return results;
}

const handler = async (req, res, sub) => {
  const sql = db();

  // Start Plaid Link. With item_id, opens update mode to re-authenticate that bank.
  if (sub === 'link-token' && req.method === 'POST') {
    const body = {
      client_name: 'Life Tracker',
      user: { client_user_id: 'owner' },
      country_codes: ['US'],
      language: 'en',
    };
    const { item_id } = req.body || {};
    if (item_id) {
      const rows = await sql`SELECT access_token_enc FROM plaid_items WHERE item_id = ${item_id}`;
      if (!rows.length) return res.status(404).json({ error: 'Unknown item' });
      body.access_token = decrypt(rows[0].access_token_enc);
    } else {
      body.products = ['transactions'];
      body.transactions = { days_requested: 180 };
    }
    const data = await plaid('/link/token/create', body);
    return res.json({ link_token: data.link_token });
  }

  // Finish Plaid Link: swap the public token for an access token and store it encrypted.
  if (sub === 'exchange' && req.method === 'POST') {
    const { public_token, institution } = req.body || {};
    if (!public_token) return res.status(400).json({ error: 'public_token required' });
    const data = await plaid('/item/public_token/exchange', { public_token });
    await sql`
      INSERT INTO plaid_items (item_id, institution, access_token_enc)
      VALUES (${data.item_id}, ${institution || 'Bank'}, ${encrypt(data.access_token)})
      ON CONFLICT (item_id) DO UPDATE SET access_token_enc = EXCLUDED.access_token_enc, needs_reauth = false`;
    const item = (await sql`SELECT * FROM plaid_items WHERE item_id = ${data.item_id}`)[0];
    let first = null;
    try { first = await syncItem(sql, item); } catch (_) { /* transactions may not be ready yet */ }
    return res.json({ ok: true, first_sync: first });
  }

  if (sub === 'sync' && (req.method === 'POST' || req.method === 'GET')) {
    return res.json({ results: await syncAll(sql) });
  }

  if (sub === 'items' && req.method === 'GET') {
    const rows = await sql`SELECT item_id, institution, last_synced, needs_reauth FROM plaid_items ORDER BY created_at`;
    return res.json(rows);
  }

  return res.status(404).json({ error: 'Not found' });
};

handler.syncAll = syncAll;
module.exports = handler;
