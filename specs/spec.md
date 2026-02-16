# Command Center — Spec v2

## Core Concept

The fundamental unit is a **task**. Everything else is metadata on that task or context pulled in to support it.

- A task has a **title**, **description**, **due date**, **status**, and **project/session**
- A task progresses through a lifecycle: backlog → todo → in_progress → review → done
- Once a task enters "todo", it gets a **tmux window** + its own **git worktree** (isolated directory, own branch)
- A task accumulates metadata as work happens:
  - **Description** — editable, stored directly in PG
  - **Plan** — relative file path stored in PG (e.g. `plans/task-42.md`)
  - **Test results** — relative file path stored in PG
  - **Commits** — JSON array of commit SHAs stored in PG
  - **PR** — JSON field with PR number/URL stored in PG
- Once done/merged, the task retains its commit and PR references for review
- Git worktree is automatically removed 7 days after merge (keeps branch history)

## Workflow

1. **Task exists** in the Postgres `tasks` table (may come from meetings, Slack, Asana, or manual entry)
2. **Pull into todo** — I decide to work on it, move it to `todo` status
3. **Gets a tmux window** — automatically or manually, the task gets a labeled window in the right tmux session (klemtek tasks → `klemtek` session, corban tasks → `corban` session)
4. **Add description** — if the task doesn't have one, I can pull context from meetings or messages, or write one directly. Editing the description updates PG
5. **Create a plan** — write a plan file, save its relative path to the task record
6. **Build it** — work happens in the tmux window. Commits accumulate, saved as JSON on the task
7. **Review** — tests run, results path saved. PR created, PR info saved as JSON
8. **Done** — task marked done, tmux window can be closed. Commits and PR remain for reference

## Task Metadata (stored in `tasks` table)

| Field | Type | Notes |
|-------|------|-------|
| `description` | TEXT | Stored directly, editable from UI |
| `plan_path` | TEXT | Relative path to plan file (e.g. `plans/task-42.md`) |
| `test_results_path` | TEXT | Relative path to test results |
| `commits` | JSONB | Array of commit SHAs, e.g. `["abc1234", "def5678"]` |
| `pr_info` | JSONB | PR metadata, e.g. `{"number": 47, "url": "...", "status": "merged"}` |
| `tmux_session` | VARCHAR | Which tmux session this task lives in (e.g. `klemtek`, `corban`) |
| `git_branch` | VARCHAR | Branch name |
| `due_date` | DATE | When it's due |
| `priority` | VARCHAR | high / medium / low |
| `status` | VARCHAR | backlog / todo / in_progress / review / blocked / done |

## Data Sources

### Tasks
- **Where**: Postgres DB, `tasks` table
- **Connection**: configured via `COMMAND_CENTER_DB_HOST`, `COMMAND_CENTER_DB_PORT`, `COMMAND_CENTER_DB_NAME`, `COMMAND_CENTER_DB_USER`, and `COMMAND_CENTER_DB_PASSWORD`

### Meetings (context for task descriptions)
- **Where**: Postgres DB, `meetings` table
- **Schema**: `id`, `project_key`, `meeting_date`, `participants` (JSON text), `summary`, `transcript_path`, `analysis_path`, `key_notes`
- **Use**: When a task lacks a description, query related meetings by `project_key` and date range to pull in context

### Messages (context for task descriptions)
- **Where**: Postgres DB, `conversation_messages` table
- **Schema**: `id`, `user_id` (BIGINT), `role`, `content`, `timestamp`
- **Use**: Query recent messages for context about a task's requirements

### Context is Available, Not Automatic
- Meetings and messages are **not** automatically pulled into tasks
- The system just knows these tables exist as context sources
- When I ask to "add context to this task", it can query meetings/messages and surface relevant info
- I decide what to pull in — nothing happens without me asking

## Organization by tmux Session

Tasks are grouped by their tmux session, which maps to a project:

| tmux session | Project | Repo path |
|-------------|---------|-----------|
| `klemtek` | Klemtek | `<path-to-klemtek-repo>` |
| `corban` | Corban | `<path-to-corban-repo>` |
| `urbit` | URBIT | `<path-to-urbit-repo>` |

- When a task moves to `todo`, it **automatically** gets a new window in the session matching its `project_key`
- The tmux window label should match the task title (truncated if needed)
- Window creation is triggered by the status change to `todo`

## UI Requirements

### Dashboard (Kanban Board)
- Keep the current dark-theme kanban layout from the mockup — it looks good
- Columns: Backlog, Todo, In Progress, Review, Done
- Cards show: title, due date, status indicators for has-plan / has-tests / has-commits / has-PR
- Cards grouped under their tmux session header

### Task Detail (Click/Popup)
- Click a task card → opens a detail view (like clicking a task in Asana)
- Shows:
  - **Title** (editable)
  - **Description** (editable, updates PG on save)
  - **Status** (changeable)
  - **Due date** (editable)
  - **Plan**: link to file if `plan_path` set, otherwise "No plan" with option to create one
  - **Tests**: link to results if `test_results_path` set
  - **Commits**: list of commit SHAs (clickable if possible)
  - **PR**: PR number/link if `pr_info` set
  - **Context**: button to pull meeting/message context for this task's project + date range
- Editing any field writes back to PG

### Send Message to tmux
- When a task has an active tmux window, I can type a message/command and send it directly to that tmux pane
- This is the "command bar" from the current mockup — keep that

### Focus Bar
- Top of dashboard: tasks due this week, ordered by due date
- Quick glance at what's urgent

## Tech Stack (Decided)

- **Frontend**: Vite + vanilla TypeScript, single CSS file, drag & drop via dnd-kit or native HTML5
- **Backend**: Bun server, single `server.ts` file with REST API
- **Database**: Postgres from env-configured connection settings (with or without an SSH tunnel), `postgres` driver (no ORM)
- **tmux**: `Bun.spawn` shelling out to `tmux` CLI
- **Local-only**: runs on `localhost:5173` (Vite) + `localhost:3001` (API)
- See `prd.md` for full architecture and API design

## DB Schema Changes Needed

```sql
-- New columns on tasks table
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS plan_path TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS test_results_path TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS commits JSONB DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS pr_info JSONB;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS tmux_session VARCHAR(100);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS git_branch VARCHAR(200);

-- Update status constraint to include 'review'
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS ck_tasks_status;
ALTER TABLE tasks ADD CONSTRAINT ck_tasks_status
  CHECK (status IN ('backlog', 'todo', 'in_progress', 'review', 'blocked', 'done'));
```

Note: `description`, `due_date`, `priority`, `project_key` already exist on the table.

## MVP Scope

1. Kanban board with task cards grouped by session
2. Task detail popup with editable description + metadata display
3. Command bar to send messages to tmux panes
4. Focus bar with upcoming due dates
5. PG read/write for all task fields
6. Meeting/message context query from task detail view
