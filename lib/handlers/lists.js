// lib/handlers/lists.js — goal lists (Piano, Spanish, Tax return, ...) with checkable items
// GET  /api/lists                       → [{id, name, goal, target_date, items:[{id, text, done, done_at}]}]
// POST /api/lists  {action, ...}
//   createList {name, goal?, target_date?}      updateList {id, name?, goal?, target_date?}
//   deleteList {id}                             addItem {list_id, text}
//   toggleItem {id, done}                       deleteItem {id}
const { db } = require('../db');

function clean(s, max) {
  const t = String(s ?? '').trim();
  return t ? t.slice(0, max) : null;
}
function dateOrNull(d) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? d : null;
}

async function allLists(sql) {
  const lists = await sql`SELECT id, name, goal, target_date, position FROM lists ORDER BY position, id`;
  const items = await sql`SELECT id, list_id, text, done, done_at FROM list_items ORDER BY done, position, id`;
  return lists.map(l => ({ ...l, items: items.filter(i => i.list_id === l.id) }));
}

module.exports = async (req, res) => {
  const sql = db();
  if (req.method === 'GET') return res.json(await allLists(sql));
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const b = req.body || {};
  const id = parseInt(b.id);

  switch (b.action) {
    case 'createList': {
      const name = clean(b.name, 60);
      if (!name) return res.status(400).json({ error: 'name required' });
      await sql`
        INSERT INTO lists (name, goal, target_date, position)
        VALUES (${name}, ${clean(b.goal, 200)}, ${dateOrNull(b.target_date)}, (SELECT COALESCE(MAX(position), 0) + 1 FROM lists))`;
      break;
    }
    case 'updateList': {
      const cur = (await sql`SELECT * FROM lists WHERE id = ${id}`)[0];
      if (!cur) return res.status(404).json({ error: 'List not found' });
      await sql`
        UPDATE lists SET
          name = ${b.name !== undefined ? clean(b.name, 60) || cur.name : cur.name},
          goal = ${b.goal !== undefined ? clean(b.goal, 200) : cur.goal},
          target_date = ${b.target_date !== undefined ? dateOrNull(b.target_date) : cur.target_date}
        WHERE id = ${id}`;
      break;
    }
    case 'deleteList':
      await sql`DELETE FROM list_items WHERE list_id = ${id}`;
      await sql`DELETE FROM lists WHERE id = ${id}`;
      break;
    case 'addItem': {
      const text = clean(b.text, 200);
      const listId = parseInt(b.list_id);
      if (!text || !listId) return res.status(400).json({ error: 'list_id and text required' });
      await sql`
        INSERT INTO list_items (list_id, text, position)
        VALUES (${listId}, ${text}, (SELECT COALESCE(MAX(position), 0) + 1 FROM list_items WHERE list_id = ${listId}))`;
      break;
    }
    case 'toggleItem': {
      const done = b.done === true || b.done === 'true';
      await sql`UPDATE list_items SET done = ${done}, done_at = ${done ? new Date().toISOString() : null} WHERE id = ${id}`;
      break;
    }
    case 'deleteItem':
      await sql`DELETE FROM list_items WHERE id = ${id}`;
      break;
    default:
      return res.status(400).json({ error: 'Unknown action' });
  }
  return res.json(await allLists(sql));
};
