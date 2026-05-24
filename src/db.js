import pg from 'pg';

const { Pool } = pg;

// ── Connection pool ────────────────────────────────────────────────────────────
const pool = new Pool({
  host:     process.env.PGHOST     || 'localhost',
  port:     Number(process.env.PGPORT)    || 5432,
  database: process.env.PGDATABASE || 'tododb',
  user:     process.env.PGUSER     || 'postgres',
  password: process.env.PGPASSWORD || 'postgres',
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => {
  console.error('[db] Unexpected pool error:', err.message);
});

export async function query(text, params) {
  const client = await pool.connect();
  try {
    return await client.query(text, params);
  } finally {
    client.release();
  }
}

// ── Groups ─────────────────────────────────────────────────────────────────────

export async function createGroup({ name, description }) {
  const { rows } = await query(
    `INSERT INTO groups (name, description)
     VALUES ($1, $2)
     RETURNING *`,
    [name, description ?? null],
  );
  return rows[0];
}

export async function listGroups() {
  const { rows } = await query(
    `SELECT * FROM groups ORDER BY name ASC`,
  );
  return rows;
}

export async function getGroupByName(name) {
  const { rows } = await query(
    `SELECT * FROM groups WHERE name ILIKE $1 LIMIT 1`,
    [name],
  );
  return rows[0] ?? null;
}

export async function getGroupById(id) {
  const { rows } = await query(
    `SELECT * FROM groups WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

// ── Todos ──────────────────────────────────────────────────────────────────────

export async function createTodo({ group_id, title, description, status, priority, due_date }) {
  const { rows } = await query(
    `INSERT INTO todos (group_id, title, description, status, priority, due_date)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [
      group_id,
      title,
      description ?? null,
      status      ?? 'pending',
      priority    ?? 'medium',
      due_date    ?? null,
    ],
  );
  return rows[0];
}

export async function getAllTodosGrouped() {
  // Returns every group (even empty ones) with its todos nested
  const { rows } = await query(
    `SELECT
       g.id            AS group_id,
       g.name          AS group_name,
       g.description   AS group_description,
       t.id            AS todo_id,
       t.title,
       t.description   AS todo_description,
       t.status,
       t.priority,
       t.due_date,
       t.created_at,
       t.updated_at
     FROM groups g
     LEFT JOIN todos t ON t.group_id = g.id
     ORDER BY g.name ASC, t.priority DESC, t.created_at ASC`,
  );

  // Group into { group: {...}, todos: [...] }
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.group_id)) {
      map.set(row.group_id, {
        group: {
          id:          row.group_id,
          name:        row.group_name,
          description: row.group_description,
        },
        todos: [],
      });
    }
    if (row.todo_id !== null) {
      map.get(row.group_id).todos.push({
        id:          row.todo_id,
        title:       row.title,
        description: row.todo_description,
        status:      row.status,
        priority:    row.priority,
        due_date:    row.due_date,
        created_at:  row.created_at,
        updated_at:  row.updated_at,
      });
    }
  }
  return [...map.values()];
}

export async function getTodosByGroup(group_id) {
  const { rows } = await query(
    `SELECT * FROM todos
     WHERE group_id = $1
     ORDER BY priority DESC, created_at ASC`,
    [group_id],
  );
  return rows;
}

export async function updateTodo(id, fields) {
  const allowed = ['title', 'description', 'status', 'priority', 'due_date', 'group_id'];
  const sets = [];
  const values = [];
  let i = 1;

  for (const key of allowed) {
    if (key in fields && fields[key] !== undefined) {
      sets.push(`${key} = $${i++}`);
      values.push(fields[key]);
    }
  }

  if (sets.length === 0) throw new Error('No valid fields provided for update');

  values.push(id);
  const { rows } = await query(
    `UPDATE todos SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
    values,
  );
  return rows[0] ?? null;
}

export async function deleteTodo(id) {
  const { rowCount } = await query(`DELETE FROM todos WHERE id = $1`, [id]);
  return rowCount > 0;
}

export async function deleteGroup(id) {
  const { rowCount } = await query(`DELETE FROM groups WHERE id = $1`, [id]);
  return rowCount > 0;
}

// ── Items ──────────────────────────────────────────────────────────────────────

export async function getItemByNameAndGroup(name, group_id) {
  const { rows } = await query(
    `SELECT * FROM items WHERE LOWER(name) = LOWER($1) AND group_id = $2 LIMIT 1`,
    [name, group_id],
  );
  return rows[0] ?? null;
}

/** Find the first item matching the given name (any group), joining group info */
export async function getItemByName(name) {
  const { rows } = await query(
    `SELECT i.*, g.name AS group_name
     FROM items i
     JOIN groups g ON g.id = i.group_id
     WHERE LOWER(i.name) = LOWER($1)
     LIMIT 1`,
    [name],
  );
  return rows[0] ?? null;
}

export async function getTodoByTitleAndGroup(title, group_id) {
  const { rows } = await query(
    `SELECT * FROM todos WHERE LOWER(title) = LOWER($1) AND group_id = $2 LIMIT 1`,
    [title, group_id],
  );
  return rows[0] ?? null;
}

export async function addItem({ name, group_id }) {
  const { rows } = await query(
    `INSERT INTO items (name, group_id) VALUES ($1, $2) RETURNING *`,
    [name, group_id],
  );
  return rows[0];
}

export async function listItems(group_id) {
  if (group_id !== undefined) {
    const { rows } = await query(
      `SELECT i.*, g.name AS group_name
       FROM items i
       JOIN groups g ON g.id = i.group_id
       WHERE i.group_id = $1
       ORDER BY i.created_at ASC`,
      [group_id],
    );
    return rows;
  }
  const { rows } = await query(
    `SELECT i.*, g.name AS group_name
     FROM items i
     JOIN groups g ON g.id = i.group_id
     ORDER BY g.name ASC, i.created_at ASC`,
  );
  return rows;
}

export async function deleteItem(id) {
  const { rowCount } = await query(`DELETE FROM items WHERE id = $1`, [id]);
  return rowCount > 0;
}

// ── Item ↔ Group links (auto-learned associations) ────────────────────────────

/** Normalise an item name for consistent key matching */
export function normaliseItemName(name) {
  return name.trim().toLowerCase();
}

/** Return the saved group for an item name, or null if unknown */
export async function getItemLink(name) {
  const { rows } = await query(
    `SELECT il.*, g.name AS group_name
     FROM item_group_links il
     JOIN groups g ON g.id = il.group_id
     WHERE il.item_name = $1`,
    [normaliseItemName(name)],
  );
  return rows[0] ?? null;
}

/** Upsert an item → group association */
export async function saveItemLink({ item_name, group_id }) {
  const { rows } = await query(
    `INSERT INTO item_group_links (item_name, group_id)
     VALUES ($1, $2)
     ON CONFLICT (item_name) DO UPDATE SET group_id = EXCLUDED.group_id
     RETURNING *`,
    [normaliseItemName(item_name), group_id],
  );
  return rows[0];
}

/**
 * Move a todo to the items table.
 * Returns the new item row, or null if the todo ID was not found.
 */
export async function convertTodoToItem(todoId) {
  // Fetch the todo first
  const { rows: todoRows } = await query(
    `SELECT * FROM todos WHERE id = $1`,
    [todoId],
  );
  const todo = todoRows[0];
  if (!todo) return null;

  // Insert as item
  const { rows: itemRows } = await query(
    `INSERT INTO items (name, group_id) VALUES ($1, $2) RETURNING *`,
    [todo.title, todo.group_id],
  );
  const item = itemRows[0];

  // Save / reinforce the item → group link
  await query(
    `INSERT INTO item_group_links (item_name, group_id)
     VALUES (LOWER($1), $2)
     ON CONFLICT (item_name) DO UPDATE SET group_id = EXCLUDED.group_id`,
    [todo.title, todo.group_id],
  );

  // Delete the original todo
  await query(`DELETE FROM todos WHERE id = $1`, [todoId]);

  return { item, fromTodo: todo };
}

/** List all saved item → group links */
export async function listItemLinks() {
  const { rows } = await query(
    `SELECT il.*, g.name AS group_name
     FROM item_group_links il
     JOIN groups g ON g.id = il.group_id
     ORDER BY il.item_name ASC`,
  );
  return rows;
}

export default pool;
