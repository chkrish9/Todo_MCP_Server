# todo-mcp-server

An MCP (Model Context Protocol) server for managing **todos organised by project**, backed by **PostgreSQL** running in Docker.

Built with Node.js, [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk), `zod`, and `pg`.

---

## Quick Start

### 1. Clone / enter the folder

```bash
cd todo-mcp-server
```

### 2. Configure environment (optional)

```bash
cp .env.example .env
# edit .env if you need custom DB credentials
```

### 3. Start with Docker Compose

```bash
docker compose up --build -d
```

This starts two containers:
- **`todo_postgres`** — PostgreSQL 16 with the schema auto-applied via `init.sql`
- **`todo_mcp_server`** — The MCP server connected to Postgres over stdio

---

## Register with Claude Desktop

Add this to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "todo": {
      "command": "docker",
      "args": [
        "compose",
        "-f", "/absolute/path/to/todo-mcp-server/docker-compose.yml",
        "run", "--rm", "-i",
        "mcp-server"
      ]
    }
  }
}
```

> **Tip:** Replace the path with the absolute path to this folder.

---

## Run locally (without Docker for the MCP server)

Start only the database:

```bash
docker compose up postgres -d
```

Install dependencies and run the server:

```bash
npm install
cp .env.example .env   # uses localhost:5432
node src/index.js
```

Register in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "todo": {
      "command": "node",
      "args": ["/absolute/path/to/todo-mcp-server/src/index.js"],
      "env": {
        "PGHOST": "localhost",
        "PGPORT": "5432",
        "PGDATABASE": "tododb",
        "PGUSER": "postgres",
        "PGPASSWORD": "postgres"
      }
    }
  }
}
```

---

## Available MCP Tools

| Tool | Description |
|---|---|
| `add_project` | Create a new project |
| `list_projects` | List all projects |
| `add_todo` | Add a todo and assign it to a project |
| `get_all_todos` | Get all todos **grouped by project** |
| `get_project_todos` | Get todos for a specific project |
| `update_todo` | Update any field of a todo |
| `delete_todo` | Delete a todo by ID |
| `delete_project` | Delete a project and all its todos |

---

## Example Usage

```
add_project name="Work" description="Day job tasks"
add_project name="Personal"

add_todo title="Fix login bug" project="Work" priority="high" due_date="2026-06-01"
add_todo title="Write unit tests" project="Work" priority="medium"
add_todo title="Buy groceries" project="Personal" priority="low"

get_all_todos
```

**Output:**

```
📁 Project: Personal
   [3] ⏳ 🟢 Buy groceries

📁 Project: Work
   [1] ⏳ 🔴 Fix login bug | due: 2026-06-01
   [2] ⏳ 🟡 Write unit tests

update_todo id=1 status="in-progress"
update_todo id=1 status="done"
delete_todo id=3
```

---

## Todo Fields

| Field | Type | Values |
|---|---|---|
| `title` | string | required |
| `project` | string | project name or ID |
| `description` | string | optional notes |
| `status` | enum | `pending` · `in-progress` · `done` |
| `priority` | enum | `low` · `medium` · `high` |
| `due_date` | date | `YYYY-MM-DD` |

---

## Database Schema

```sql
projects (id, name, description, created_at, updated_at)
todos    (id, project_id → projects, title, description,
          status, priority, due_date, created_at, updated_at)
```
