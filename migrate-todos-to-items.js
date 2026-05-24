/**
 * One-time migration: move todos that are actually items (Tomato, Cucumber, etc.)
 * from the todos table into the items table.
 *
 * Usage:
 *   node migrate-todos-to-items.js
 *
 * Or pass specific todo IDs as arguments:
 *   node migrate-todos-to-items.js 6 7
 */

import 'dotenv/config';
import pg from 'pg';

const { Pool } = pg;

const pool = new Pool({
  host:     process.env.PGHOST     || 'localhost',
  port:     Number(process.env.PGPORT)    || 5432,
  database: process.env.PGDATABASE || 'tododb',
  user:     process.env.PGUSER     || 'postgres',
  password: process.env.PGPASSWORD || 'postgres',
});

async function migrate() {
  const client = await pool.connect();
  try {
    const ids = process.argv.slice(2).map(Number).filter(Boolean);

    let todos;
    if (ids.length > 0) {
      // Migrate specific IDs passed as CLI args
      const { rows } = await client.query(
        `SELECT * FROM todos WHERE id = ANY($1::int[])`,
        [ids],
      );
      todos = rows;
    } else {
      // Default: migrate todos that look like plain items
      // (pending status, medium priority, no description, no due date)
      const { rows } = await client.query(
        `SELECT * FROM todos
         WHERE status = 'pending'
           AND priority = 'medium'
           AND description IS NULL
           AND due_date IS NULL`,
      );
      todos = rows;
    }

    if (todos.length === 0) {
      console.log('No todos to migrate.');
      return;
    }

    console.log(`Migrating ${todos.length} todo(s) → items...\n`);

    for (const todo of todos) {
      // Insert into items table
      const { rows: itemRows } = await client.query(
        `INSERT INTO items (name, group_id) VALUES ($1, $2) RETURNING *`,
        [todo.title, todo.group_id],
      );
      const item = itemRows[0];

      // Upsert item → group link
      await client.query(
        `INSERT INTO item_group_links (item_name, group_id)
         VALUES (LOWER($1), $2)
         ON CONFLICT (item_name) DO UPDATE SET group_id = EXCLUDED.group_id`,
        [todo.title, todo.group_id],
      );

      // Delete the todo
      await client.query(`DELETE FROM todos WHERE id = $1`, [todo.id]);

      console.log(`  ✅ "${todo.title}" (todo #${todo.id}) → item #${item.id}`);
    }

    console.log('\nMigration complete!');
  } finally {
    client.release();
    await pool.end();
  }
}

migrate().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
