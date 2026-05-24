import 'dotenv/config';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  createGroup,
  listGroups,
  getGroupByName,
  getGroupById,
  createTodo,
  getAllTodosGrouped,
  getTodosByGroup,
  updateTodo,
  deleteTodo,
  deleteGroup,
  addItem,
  listItems,
  deleteItem,
  getItemLink,
  saveItemLink,
  listItemLinks,
  getItemByNameAndGroup,
  getItemByName,
  getTodoByTitleAndGroup,
  convertTodoToItem,
} from './db.js';

// ── Helper: format grouped todos for display ───────────────────────────────────
function formatGroupedTodos(groups) {
  if (groups.length === 0) return 'No groups found.';

  return groups
    .map(({ group, todos }) => {
      const header = `📁 Group: ${group.name}` +
        (group.description ? ` — ${group.description}` : '');

      if (todos.length === 0) {
        return `${header}\n   (no todos yet)`;
      }

      const lines = todos.map((t) => {
        const statusIcon = { pending: '⏳', 'in-progress': '🔄', done: '✅' }[t.status] ?? '❓';
        const priorityIcon = { high: '🔴', medium: '🟡', low: '🟢' }[t.priority] ?? '';
        const due = t.due_date
          ? ` | due: ${new Date(t.due_date).toISOString().slice(0, 10)}`
          : '';
        const desc = t.description ? `\n       ${t.description}` : '';
        return `   [${t.id}] ${statusIcon} ${priorityIcon} ${t.title}${due}${desc}`;
      });

      return `${header}\n${lines.join('\n')}`;
    })
    .join('\n\n');
}

// ── Server factory — creates a fresh McpServer per SSE connection ──────────────
function createServer() {
  const server = new McpServer({
    name: 'todo-mcp-server',
    version: '1.0.0',
  });

// ── Tool: add_group ────────────────────────────────────────────────────────────
server.tool(
  'add_group',
  'Create a new group that todos can be assigned to',
  {
    name: z.string().min(1).describe('Unique group name'),
    description: z.string().optional().describe('Optional group description'),
  },
  async ({ name, description }) => {
    try {
      const group = await createGroup({ name, description });
      return {
        content: [{
          type: 'text',
          text: `✅ Group created!\n  ID: ${group.id}\n  Name: ${group.name}` +
            (group.description ? `\n  Description: ${group.description}` : ''),
        }],
      };
    } catch (err) {
      if (err.code === '23505') {
        return { content: [{ type: 'text', text: `❌ A group named "${name}" already exists.` }] };
      }
      throw err;
    }
  },
);

// ── Tool: list_groups ──────────────────────────────────────────────────────────
server.tool(
  'list_groups',
  'List all groups',
  {},
  async () => {
    const groups = await listGroups();
    if (groups.length === 0) {
      return { content: [{ type: 'text', text: 'No groups yet. Use add_group to create one.' }] };
    }
    const lines = groups.map(
      (g) => `  [${g.id}] ${g.name}` + (g.description ? ` — ${g.description}` : ''),
    );
    return { content: [{ type: 'text', text: `Groups:\n${lines.join('\n')}` }] };
  },
);

// ── Tool: add_todo ─────────────────────────────────────────────────────────────
server.tool(
  'add_todo',
  'Add a new TASK/TODO (with status, priority, due date) and assign it to a group. Use this for actionable tasks to track and complete — NOT for shopping or grocery items. If no group is given and the title matches an existing item, the item\'s group is used automatically.',
  {
    title: z.string().min(1).describe('Todo title'),
    group: z.string().optional().describe('Group name (or numeric ID) — omit to auto-detect from matching item'),
    description: z.string().optional().describe('Optional longer description / notes'),
    status: z.enum(['pending', 'in-progress', 'done']).optional().default('pending'),
    priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
    due_date: z.string().optional().describe('Due date in YYYY-MM-DD format'),
  },
  async ({ title, group, description, status, priority, due_date }) => {
    let grp = null;

    if (group !== undefined) {
      // Explicit group provided — resolve it
      const numericId = Number(group);
      grp = (!isNaN(numericId) && String(numericId) === group)
        ? await getGroupById(numericId)
        : await getGroupByName(group);

      if (!grp) {
        return {
          content: [{
            type: 'text',
            text: `❌ Group "${group}" not found. Use list_groups to see available groups, or add_group to create a new one.`,
          }],
        };
      }
    } else {
      // No group given — check if the title matches an existing item and inherit its group
      const matchingItem = await getItemByName(title);
      if (matchingItem) {
        grp = { id: matchingItem.group_id, name: matchingItem.group_name };
      } else {
        // No item match and no group supplied — ask the user
        const groups = await listGroups();
        const groupList = groups.length
          ? groups.map((g) => `  [${g.id}] ${g.name}`).join('\n')
          : '  (no groups yet — use add_group to create one)';
        return {
          content: [{
            type: 'text',
            text: `❓ No item named "${title}" found to auto-detect a group. Please specify a group.\n\nAvailable groups:\n${groupList}\n\nRe-run: add_todo with title="${title}" and group="<group name or ID>".`,
          }],
        };
      }
    }

    // Duplicate check
    const existingTodo = await getTodoByTitleAndGroup(title, grp.id);
    if (existingTodo) {
      return {
        content: [{
          type: 'text',
          text: `❌ A todo titled "${title}" already exists in group "${grp.name}" (ID: ${existingTodo.id}). Duplicate not added.`,
        }],
      };
    }

    const todo = await createTodo({
      group_id: grp.id,
      title,
      description,
      status,
      priority,
      due_date: due_date ?? null,
    });

    return {
      content: [{
        type: 'text',
        text: `✅ Todo added!\n  ID: ${todo.id}\n  Title: ${todo.title}\n  Group: ${grp.name}\n  Status: ${todo.status}\n  Priority: ${todo.priority}` +
          (todo.due_date ? `\n  Due: ${new Date(todo.due_date).toISOString().slice(0, 10)}` : ''),
      }],
    };
  },
);

// ── Tool: get_all_todos ────────────────────────────────────────────────────────
server.tool(
  'get_all_todos',
  'Get all TASKS/TODOS (with status, priority, due dates) grouped by group. Use this ONLY for task management — NOT for shopping lists, grocery lists, or physical items. For physical/shopping items use list_items instead.',
  {},
  async () => {
    const groups = await getAllTodosGrouped();
    return { content: [{ type: 'text', text: formatGroupedTodos(groups) }] };
  },
);

// ── Tool: get_group_todos ──────────────────────────────────────────────────────
server.tool(
  'get_group_todos',
  'Get all todos for a specific group (by group name or ID)',
  {
    group: z.string().describe('Group name or numeric ID'),
  },
  async ({ group }) => {
    let grp = null;
    const numericId = Number(group);
    if (!isNaN(numericId) && String(numericId) === group) {
      grp = await getGroupById(numericId);
    } else {
      grp = await getGroupByName(group);
    }

    if (!grp) {
      return { content: [{ type: 'text', text: `❌ Group "${group}" not found.` }] };
    }

    const todos = await getTodosByGroup(grp.id);
    const grouped = [{ group: grp, todos }];
    return { content: [{ type: 'text', text: formatGroupedTodos(grouped) }] };
  },
);

// ── Tool: update_todo ──────────────────────────────────────────────────────────
server.tool(
  'update_todo',
  'Update a todo by its ID (any combination of fields)',
  {
    id: z.number().int().positive().describe('Todo ID to update'),
    title: z.string().min(1).optional(),
    description: z.string().optional(),
    status: z.enum(['pending', 'in-progress', 'done']).optional(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
    due_date: z.string().optional().describe('Due date YYYY-MM-DD, or empty string to clear'),
    group: z.string().optional().describe('Move todo to a different group (name or ID)'),
  },
  async ({ id, title, description, status, priority, due_date, group }) => {
    const fields = {};
    if (title !== undefined) fields.title = title;
    if (description !== undefined) fields.description = description;
    if (status !== undefined) fields.status = status;
    if (priority !== undefined) fields.priority = priority;
    if (due_date !== undefined) fields.due_date = due_date === '' ? null : due_date;

    if (group !== undefined) {
      const numericId = Number(group);
      const grp = (!isNaN(numericId) && String(numericId) === group)
        ? await getGroupById(numericId)
        : await getGroupByName(group);
      if (!grp) {
        return { content: [{ type: 'text', text: `❌ Group "${group}" not found.` }] };
      }
      fields.group_id = grp.id;
    }

    const updated = await updateTodo(id, fields);
    if (!updated) {
      return { content: [{ type: 'text', text: `❌ Todo with ID ${id} not found.` }] };
    }

    return {
      content: [{
        type: 'text',
        text: `✅ Todo #${updated.id} updated!\n  Title: ${updated.title}\n  Status: ${updated.status}\n  Priority: ${updated.priority}` +
          (updated.due_date ? `\n  Due: ${new Date(updated.due_date).toISOString().slice(0, 10)}` : ''),
      }],
    };
  },
);

// ── Tool: delete_todo ──────────────────────────────────────────────────────────
server.tool(
  'delete_todo',
  'Delete a todo by its ID',
  {
    id: z.number().int().positive().describe('Todo ID to delete'),
  },
  async ({ id }) => {
    const deleted = await deleteTodo(id);
    return {
      content: [{
        type: 'text',
        text: deleted
          ? `✅ Todo #${id} deleted.`
          : `❌ Todo with ID ${id} not found.`,
      }],
    };
  },
);

// ── Tool: convert_todo_to_item ─────────────────────────────────────────────────
server.tool(
  'convert_todo_to_item',
  'Move a todo to the items list (use when something was mistakenly added as a todo instead of an item)',
  {
    id: z.number().int().positive().describe('Todo ID to convert to an item'),
  },
  async ({ id }) => {
    const result = await convertTodoToItem(id);
    if (!result) {
      return { content: [{ type: 'text', text: `❌ Todo with ID ${id} not found.` }] };
    }
    const { item, fromTodo } = result;
    return {
      content: [{
        type: 'text',
        text: `✅ Converted todo → item!\n  "${fromTodo.title}" is now an item (ID: ${item.id}) in group ID ${item.group_id}.\n  The todo (ID: ${id}) has been removed.`,
      }],
    };
  },
);

// ── Tool: delete_group ─────────────────────────────────────────────────────────
server.tool(
  'delete_group',
  'Delete a group and all its todos (by group name or ID)',
  {
    group: z.string().describe('Group name or numeric ID'),
  },
  async ({ group }) => {
    let grp = null;
    const numericId = Number(group);
    if (!isNaN(numericId) && String(numericId) === group) {
      grp = await getGroupById(numericId);
    } else {
      grp = await getGroupByName(group);
    }

    if (!grp) {
      return { content: [{ type: 'text', text: `❌ Group "${group}" not found.` }] };
    }

    await deleteGroup(grp.id);
    return {
      content: [{
        type: 'text',
        text: `✅ Group "${grp.name}" and all its todos have been deleted.`,
      }],
    };
  },
);

// ── Tool: add_item ─────────────────────────────────────────────────────────────
server.tool(
  'add_item',
  'Add a SHOPPING/GROCERY/PHYSICAL ITEM (not a task or todo) to a group. Use this for things to buy, ingredients, or inventory entries — NOT for tasks. If no group is given, the saved link is used automatically; if no link exists you will be asked which group to use.',
  {
    name: z.string().min(1).describe('Item name, e.g. "tomatoes"'),
    group: z.string().optional().describe('Group name or numeric ID (optional — omit to auto-detect from saved links)'),
  },
  async ({ name, group }) => {
    let grp = null;

    if (group !== undefined) {
      // Explicit group provided — resolve it
      const numericId = Number(group);
      grp = (!isNaN(numericId) && String(numericId) === group)
        ? await getGroupById(numericId)
        : await getGroupByName(group);

      if (!grp) {
        return { content: [{ type: 'text', text: `❌ Group "${group}" not found. Use list_groups to see available groups.` }] };
      }
    } else {
      // No group given — look up saved link
      const link = await getItemLink(name);
      if (link) {
        grp = { id: link.group_id, name: link.group_name };
      } else {
        // No link found — ask the user to specify
        const groups = await listGroups();
        const groupList = groups.length
          ? groups.map((g) => `  [${g.id}] ${g.name}`).join('\n')
          : '  (no groups yet — use add_group to create one)';
        return {
          content: [{
            type: 'text',
            text: `❓ No group linked to "${name}" yet. Which group should it go to?\n\nAvailable groups:\n${groupList}\n\nRe-run: add_item with name="${name}" and group="<group name or ID>".\nThe link will be saved so next time "${name}" is added automatically.`,
          }],
        };
      }
    }

    // Duplicate check
    const existingItem = await getItemByNameAndGroup(name, grp.id);
    if (existingItem) {
      return {
        content: [{
          type: 'text',
          text: `❌ "${name}" already exists in group "${grp.name}" (item ID: ${existingItem.id}). Duplicate not added.`,
        }],
      };
    }

    // Add the item
    const item = await addItem({ name, group_id: grp.id });

    // Save / reinforce the link for future use
    await saveItemLink({ item_name: name, group_id: grp.id });

    return {
      content: [{
        type: 'text',
        text: `✅ "${item.name}" added to group "${grp.name}" (item ID: ${item.id}).`,
      }],
    };
  },
);

// ── Tool: list_items ───────────────────────────────────────────────────────────
server.tool(
  'list_items',
  'List all SHOPPING/GROCERY/PHYSICAL ITEMS (not tasks or todos). Use this when the user asks to see their items, shopping list, grocery list, or inventory. These are simple named entries with NO status or priority — completely separate from todos/tasks.',
  {
    group: z.string().optional().describe('Group name or numeric ID to filter by (omit for all items)'),
  },
  async ({ group }) => {
    let group_id;

    if (group !== undefined) {
      const numericId = Number(group);
      const grp = (!isNaN(numericId) && String(numericId) === group)
        ? await getGroupById(numericId)
        : await getGroupByName(group);

      if (!grp) {
        return { content: [{ type: 'text', text: `❌ Group "${group}" not found.` }] };
      }
      group_id = grp.id;
    }

    const items = await listItems(group_id);
    if (items.length === 0) {
      return { content: [{ type: 'text', text: group ? `No items in group "${group}".` : 'No items found.' }] };
    }

    // Group by group_name for display
    const map = new Map();
    for (const item of items) {
      if (!map.has(item.group_name)) map.set(item.group_name, []);
      map.get(item.group_name).push(item);
    }

    const lines = [...map.entries()].map(([groupName, groupItems]) => {
      const rows = groupItems.map((i) => `   [${i.id}] ${i.name}`).join('\n');
      return `📦 ${groupName}\n${rows}`;
    });

    return { content: [{ type: 'text', text: lines.join('\n\n') }] };
  },
);

// ── Tool: delete_item ──────────────────────────────────────────────────────────
server.tool(
  'delete_item',
  'Delete an item by its ID',
  {
    id: z.number().int().positive().describe('Item ID to delete'),
  },
  async ({ id }) => {
    const deleted = await deleteItem(id);
    return {
      content: [{
        type: 'text',
        text: deleted ? `✅ Item #${id} deleted.` : `❌ Item with ID ${id} not found.`,
      }],
    };
  },
);

// ── Tool: link_item ────────────────────────────────────────────────────────────
server.tool(
  'link_item',
  'Manually link an item name to a group so future add_item calls auto-assign it',
  {
    item_name: z.string().min(1).describe('Item name to link, e.g. "tomatoes"'),
    group: z.string().describe('Group name or numeric ID'),
  },
  async ({ item_name, group }) => {
    const numericId = Number(group);
    const grp = (!isNaN(numericId) && String(numericId) === group)
      ? await getGroupById(numericId)
      : await getGroupByName(group);

    if (!grp) {
      return { content: [{ type: 'text', text: `❌ Group "${group}" not found. Use list_groups to see available groups.` }] };
    }

    await saveItemLink({ item_name, group_id: grp.id });
    return {
      content: [{
        type: 'text',
        text: `✅ "${item_name}" is now linked to group "${grp.name}". Future "add_item" calls will auto-assign it there.`,
      }],
    };
  },
);

// ── Tool: list_item_links ──────────────────────────────────────────────────────
server.tool(
  'list_item_links',
  'Show all saved item → group links (auto-learned associations)',
  {},
  async () => {
    const links = await listItemLinks();
    if (links.length === 0) {
      return { content: [{ type: 'text', text: 'No item links saved yet. They are created automatically when you add items.' }] };
    }
    const lines = links.map((l) => `  "${l.item_name}" → ${l.group_name}`);
    return { content: [{ type: 'text', text: `Item links:\n${lines.join('\n')}` }] };
  },
);

  return server;
} // end createServer()

// ── Start ──────────────────────────────────────────────────────────────────────
const server = createServer();
const transport = new StdioServerTransport();
await server.connect(transport);
