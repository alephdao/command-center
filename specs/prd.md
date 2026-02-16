# Command Center — PRD

## 1. Overview

A local-only web dashboard for managing coding tasks across projects. Backed by the Postgres database, integrated with tmux for terminal session management. Runs on `localhost` via Vite + Bun.

**One sentence**: A kanban board that reads/writes tasks from PG, shows their metadata (plan, tests, commits, PR), and lets me send commands directly to tmux sessions.

---

## 2. Architecture

```
┌──────────────────────────────────┐
│  Browser (localhost:5173)        │
│  Vite + vanilla TS               │
│  - Kanban board with drag & drop │
│  - Task detail modal             │
│  - Focus bar                     │
│  - Command bar (tmux send)       │
└──────────┬───────────────────────┘
           │ fetch /api/*
┌──────────▼───────────────────────┐
│  Bun server (localhost:3001)     │
│  Single server.ts file           │
│  - REST API for PG CRUD          │
│  - tmux command execution        │
│  - git status polling            │
└──────────┬───────────────────────┘
           │ SQL via pg driver
┌──────────▼───────────────────────┐
│  Postgres (configured via .env)      │
│  Optional SSH tunnel                 │
│  - tasks table                   │
│  - meetings table                │
│  - conversation_messages table   │
└──────────────────────────────────┘
```

### Tech Stack

| Layer | Choice | Why |
|-------|--------|-----|
| Frontend | Vite + vanilla TypeScript | Lightest possible, no framework overhead |
| Drag & drop | [@dnd-kit/core](https://dndkit.com/) or native HTML5 drag | Kanban column reordering |
| Backend | Bun (single `server.ts`) | Fast, native TS, built-in server |
| PG client | `postgres` (porsager/postgres) or `pg` | Lightweight, no ORM needed |
| tmux | `Bun.spawn` shelling out to `tmux` CLI | Direct, no abstraction needed |
| CSS | Single CSS file, no framework | Matches existing mockup dark theme |

### File Structure

```
command-center/
├── prd.md
├── spec.md
├── spec-v1-archived.md
├── mockup.html
├── package.json
├── bunfig.toml              # bun config if needed
├── vite.config.ts
├── server/
│   ├── server.ts            # all API routes, single file
│   └── db.ts                # PG connection pool
├── src/
│   ├── index.html
│   ├── main.ts              # app entry
│   ├── style.css            # all styles (dark theme from mockup)
│   ├── api.ts               # fetch wrappers for /api/*
│   ├── kanban.ts            # board rendering + drag & drop
│   ├── task-detail.ts       # modal/popup for editing a task
│   ├── focus-bar.ts         # top bar with upcoming tasks
│   ├── command-bar.ts       # tmux send-keys UI
│   └── types.ts             # shared TypeScript types
└── migrations/
    └── 002_command_center.sql  # schema changes
```

---

## 3. Database

### Current `tasks` Table (as-is)

| Column | Type | Default | Notes |
|--------|------|---------|-------|
| id | SERIAL | auto | PK |
| project_key | VARCHAR(50) | — | NOT NULL, indexed |
| title | VARCHAR(500) | — | NOT NULL |
| description | TEXT | NULL | |
| assignee_key | VARCHAR(100) | NULL | |
| assignee_name | VARCHAR(200) | NULL | |
| priority | VARCHAR(20) | 'MEDIUM' | |
| status | VARCHAR(20) | 'backlog' | CHECK: backlog/todo/in_progress/blocked/done |
| due_date | VARCHAR(50) | NULL | currently a string, not DATE |
| meeting_id | INTEGER | NULL | FK → meetings.id |
| meeting_date | VARCHAR(50) | NULL | |
| asana_task_id | VARCHAR(100) | NULL | indexed |
| asana_task_url | TEXT | NULL | |
| last_synced_at | TIMESTAMP | NULL | |
| created_at | TIMESTAMP | now() | |
| updated_at | TIMESTAMP | now() | |

### New Columns to Add

| Column | Type | Default | Purpose |
|--------|------|---------|---------|
| plan_path | TEXT | NULL | Relative file path to plan document |
| test_results_path | TEXT | NULL | Relative file path to test results |
| commits | JSONB | '[]' | Array of commit SHAs: `["abc1234", "def5678"]` |
| pr_info | JSONB | NULL | PR metadata: `{"number": 47, "url": "...", "status": "open"}` |
| tmux_session | VARCHAR(100) | NULL | tmux session name (e.g. `klemtek`, `corban`) |
| tmux_window | VARCHAR(100) | NULL | tmux window identifier (e.g. `klemtek:3`) |
| git_branch | VARCHAR(200) | NULL | Branch name for this task |
| git_worktree_path | TEXT | NULL | Absolute path to this task's git worktree |
| merged_at | TIMESTAMP | NULL | When the task was marked done/merged. Used for worktree cleanup |

### Constraint Change

```sql
-- Add 'review' to status enum
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS ck_tasks_status;
ALTER TABLE tasks ADD CONSTRAINT ck_tasks_status
  CHECK (status IN ('backlog', 'todo', 'in_progress', 'review', 'blocked', 'done'));
```

### Migration SQL

```sql
-- migrations/002_command_center.sql
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS plan_path TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS test_results_path TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS commits JSONB DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS pr_info JSONB;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS tmux_session VARCHAR(100);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS tmux_window VARCHAR(100);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS git_branch VARCHAR(200);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS git_worktree_path TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS merged_at TIMESTAMP;

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS ck_tasks_status;
ALTER TABLE tasks ADD CONSTRAINT ck_tasks_status
  CHECK (status IN ('backlog', 'todo', 'in_progress', 'review', 'blocked', 'done'));
```

### Related Tables (read-only, for context)

**meetings**: `id`, `project_key`, `meeting_date`, `participants` (JSON text), `summary`, `transcript_path`, `analysis_path`, `key_notes`, `created_at`, `updated_at`

**conversation_messages**: `id`, `user_id` (BIGINT), `role`, `content`, `timestamp`

These are queried on-demand when I ask for context on a task. Never written to by the command center.

---

## 4. API Endpoints

All endpoints served by `server.ts` on `localhost:3001`.

### Tasks CRUD

| Method | Path | Body | Description |
|--------|------|------|-------------|
| GET | `/api/tasks` | — | All tasks, optionally filtered by `?status=X&project_key=Y` |
| GET | `/api/tasks/:id` | — | Single task by ID |
| PATCH | `/api/tasks/:id` | `{ field: value, ... }` | Update any editable fields on a task. Returns updated task |
| POST | `/api/tasks` | `{ title, project_key, ... }` | Create a new task |

**Editable fields via PATCH**: `title`, `description`, `status`, `priority`, `due_date`, `plan_path`, `test_results_path`, `commits`, `pr_info`, `tmux_session`, `tmux_window`, `git_branch`, `git_worktree_path`, `assignee_key`, `assignee_name`

**Side effects on status change**:
- `status` → `todo`: creates tmux window + git worktree (see sections 6 & 7)
- `status` → `done`: sets `merged_at` to now, starts 7-day worktree cleanup countdown

### Task Status Change (Drag & Drop)

| Method | Path | Body | Description |
|--------|------|------|-------------|
| PATCH | `/api/tasks/:id` | `{ "status": "in_progress" }` | Moves task to new column. Same endpoint as general update |

### Context Queries

| Method | Path | Query Params | Description |
|--------|------|-------------|-------------|
| GET | `/api/context/meetings` | `?project_key=X&from=DATE&to=DATE` | Recent meetings for a project |
| GET | `/api/context/messages` | `?limit=50&from=DATE&to=DATE` | Recent conversation messages |

### tmux

| Method | Path | Body | Description |
|--------|------|------|-------------|
| POST | `/api/tmux/send` | `{ "target": "klemtek:3", "keys": "ls -la\n" }` | Send keystrokes to a tmux pane via `tmux send-keys` |
| GET | `/api/tmux/sessions` | — | List all tmux sessions + windows (for UI display) |
| POST | `/api/tmux/create-window` | `{ "session": "klemtek", "name": "fix-auth-bug" }` | Create a new named window in a session |

### Health

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/health` | Returns OK + DB connection status |

---

## 5. Frontend Components

### 5.1 Focus Bar (top of page)

- Horizontal bar at the very top
- Shows tasks where `due_date <= end_of_this_week` AND `status NOT IN ('done')`
- Ordered by `due_date ASC, priority DESC`
- Each item shows: title, colored status dot, due date (relative: "today", "Wed", "Fri")
- Clicking a task in the focus bar opens the task detail modal
- Polls `/api/tasks` on page load + every 30s

### 5.2 Kanban Board (main area)

- 6 columns: **Backlog**, **Todo**, **In Progress**, **Review**, **Blocked**, **Done**
- Cards within each column are grouped under session headers (klemtek, corban, urbit)
- **Drag and drop**: drag a card between columns to change its status
  - On drop: `PATCH /api/tasks/:id { status: newStatus }`
  - If dragged to "Todo": triggers tmux window creation (server-side)
  - Optimistic UI update, rollback on error
- **Card contents**:
  - Task title (truncated if long)
  - Due date (if set), colored red if overdue, yellow if today
  - Metadata indicators (small icons/dots):
    - Has description: subtle indicator
    - Has plan: icon (e.g. small document icon)
    - Has commits: icon with count
    - Has PR: icon with PR number
    - Has tests: icon
  - tmux session badge (e.g. `klemtek`)
  - Git branch name (if set, truncated)
- **Click**: opens task detail modal
- Polls `/api/tasks` every 15s for fresh data

### 5.3 Task Detail Modal

Opens when clicking any task card. Full-screen overlay or side panel.

**Layout** (top to bottom):

```
┌─────────────────────────────────────────────────────────┐
│  [Title - editable inline]                    [X close] │
│                                                         │
│  Status: [dropdown: backlog/todo/in_progress/...]       │
│  Priority: [dropdown: high/medium/low]                  │
│  Due date: [date picker]                                │
│  Project: klemtek                    Session: klemtek    │
│  Assignee: [text field]                                 │
│                                                         │
│  ── Description ─────────────────────────────────────── │
│  [textarea, editable, auto-saves on blur or debounce]   │
│                                                         │
│  ── Artifacts ───────────────────────────────────────── │
│  Plan:    plans/task-42.md            [open] [clear]    │
│  Tests:   tests/results-42.json       [open] [clear]    │
│  Branch:  feat/fix-auth-bug           [edit]            │
│                                                         │
│  ── Commits ─────────────────────────────────────────── │
│  • abc1234  (2 hours ago)                               │
│  • def5678  (yesterday)                                 │
│  [+ add commit]                                         │
│                                                         │
│  ── Pull Request ────────────────────────────────────── │
│  PR #47 — open                        [link to GH]      │
│  [edit PR info]                                         │
│                                                         │
│  ── Context ─────────────────────────────────────────── │
│  [Load meetings]  [Load messages]                       │
│  (shows results inline when clicked)                    │
│                                                         │
│  ── tmux ────────────────────────────────────────────── │
│  Session: klemtek:3                                     │
│  [input field: type command] [Send]                     │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

**Behaviors**:
- Every field change triggers `PATCH /api/tasks/:id` with the changed field
- Description auto-saves after 1s debounce on typing
- Title editable by clicking on it (inline edit)
- Status/priority via dropdowns
- Due date via native date input
- Plan path, test results path: text fields, editable
- Commits: shown as list, can add new SHA manually
- PR info: editable JSON-backed fields (number, url, status)
- Context buttons query `/api/context/meetings` and `/api/context/messages`, render results inline as read-only cards
- tmux command bar at the bottom: type a command, hit Enter or click Send → `POST /api/tmux/send`

### 5.4 Command Bar (global)

- When a task card is selected (clicked once, not opened in modal), a compact command bar appears at the bottom of the screen
- Shows the target tmux session:window
- Text input + Send button
- Sends to `POST /api/tmux/send`
- This is a quick way to send a command without opening the full modal

---

## 6. tmux Integration

### Session-to-Project Mapping

| project_key | tmux session | repo path |
|-------------|-------------|-----------|
| klemtek | `default` (klemtek) | `<path-to-klemtek-repo>` |
| corban | `corban` | `<path-to-corban-repo>` |
| urbit | `urbit` | `<path-to-urbit-repo>` |

This mapping is config — hardcoded initially, config file later.

### Auto-Create Window + Worktree on Todo

When a task's status changes to `todo`:

1. Server looks up the `project_key` → tmux session name + repo path
2. Creates a git worktree (see section 7)
3. Creates a tmux window with `cd` into the worktree:
   ```bash
   tmux new-window -t <session> -n "<task-title-truncated>" -c "<worktree-path>"
   ```
4. Stores `tmux_session`, `tmux_window`, `git_branch`, `git_worktree_path` on the task

If the tmux session doesn't exist (not running), skip window creation silently — the task still moves to todo, the worktree still gets created. The tmux window can be created later when the session starts.

### Send Keys

`POST /api/tmux/send` runs:
```bash
tmux send-keys -t <target> "<keys>" Enter
```

Where `target` is the value from `tasks.tmux_window` (e.g. `default:3`).

### List Sessions

`GET /api/tmux/sessions` runs:
```bash
tmux list-sessions -F "#{session_name}"
tmux list-windows -t <session> -F "#{window_index}:#{window_name}"
```

Returns structured JSON for the UI.

---

## 7. Git Worktree Integration

Every task gets its own isolated git worktree. This means each task has its own directory with its own branch — no `git stash` or branch switching needed.

### Worktree Lifecycle

```
Task created (backlog)
  → no worktree yet

Task → todo
  → git worktree add <path> -b <branch>
  → tmux window opens cd'd into worktree

Task → in_progress / review / blocked
  → worktree stays, work continues

Task → done
  → merged_at = now()
  → worktree stays for 7 more days

7 days after merged_at
  → git worktree remove <path>
  → branch optionally deleted
```

### Worktree Directory Layout

Worktrees live in a `.worktrees/` directory inside each repo:

```
<path-to-klemtek-repo>/
├── .worktrees/
│   ├── task-42-fix-auth-bug/       ← worktree for task 42
│   ├── task-55-roi-dashboard/      ← worktree for task 55
│   └── task-61-booking-metrics/    ← worktree for task 61
├── src/                            ← main working tree (main branch)
├── ...
```

Naming convention: `task-<id>-<slugified-title>` (truncated to 50 chars)

### Worktree Creation (on status → todo)

```bash
# 1. Create branch from main
cd <repo-path>
git worktree add .worktrees/task-<id>-<slug> -b task/<id>-<slug> main

# 2. Store on task record
#    git_branch = "task/<id>-<slug>"
#    git_worktree_path = "<repo-path>/.worktrees/task-<id>-<slug>"
```

- Branch naming: `task/<id>-<slug>` (e.g. `task/42-fix-auth-bug`)
- Worktree is branched off `main` (or whatever the default branch is)
- If worktree already exists (task moved back and forth), skip creation

### Worktree Cleanup (7 days after done)

When a task moves to `done`:
1. `merged_at` is set to `now()`
2. Worktree is **not** removed immediately — you may need to reference it

Cleanup runs on a schedule (server startup + every hour):
1. Query: `SELECT * FROM tasks WHERE status = 'done' AND merged_at < now() - interval '7 days' AND git_worktree_path IS NOT NULL`
2. For each result:
   ```bash
   git worktree remove <worktree-path> --force
   # Optionally: git branch -d <branch> (if merged)
   ```
3. Set `git_worktree_path = NULL` on the task (keep other fields for history)

### Worktree API Endpoints

| Method | Path | Body | Description |
|--------|------|------|-------------|
| POST | `/api/git/worktree` | `{ "taskId": 42 }` | Manually create worktree for a task (if auto-create failed) |
| DELETE | `/api/git/worktree/:taskId` | — | Manually remove a task's worktree early |
| GET | `/api/git/worktrees` | — | List all active worktrees across repos |

### Config Addition

```ts
projects: {
  klemtek: {
    tmuxSession: "default",
    repoPath: "<path-to-klemtek-repo>",
    worktreeDir: ".worktrees",  // relative to repoPath
    defaultBranch: "main",
  },
  // ...
},
worktreeCleanup: {
  retentionDays: 7,         // days after merged_at before removal
  pollIntervalMs: 3600000,  // check every hour
},
```

### UI Display

- Task detail modal shows worktree path (read-only, with copy button)
- Kanban card shows a small worktree indicator if `git_worktree_path` is set
- "Done" column cards show days remaining until worktree cleanup (e.g. "worktree: 5d left")

---

## 8. Styling (unchanged)

Carry forward the dark theme from `mockup.html`:

- Background: `#0d1117` (page), `#161b22` (cards/panels)
- Text: `#e6edf3` (primary), `#8b949e` (secondary)
- Borders: `#30363d`
- Accent: `#58a6ff` (links, selected states)
- Status colors:
  - in_progress: `#3fb950` (green)
  - todo: `#d29922` (yellow)
  - review: `#a371f7` (purple)
  - blocked: `#f85149` (red)
  - done: `#8b949e` (gray)
  - backlog: `#484f58` (dim)
- Font: `SF Mono, Fira Code, JetBrains Mono, monospace` at 13px
- Card hover: slight border highlight
- Drag preview: semi-transparent card with drop shadow
- Modal: dark overlay backdrop with centered/right-panel content area

---

## 9. Data Flow

### Page Load
1. Frontend fetches `GET /api/tasks`
2. Groups tasks by status (for columns) and by project_key (for section headers within columns)
3. Renders kanban board
4. Focus bar filters for tasks due this week
5. Fetches `GET /api/tmux/sessions` to know which sessions are active (for display)

### Drag Task to New Column
1. User drags card from "Backlog" to "Todo"
2. Frontend optimistically moves card in DOM
3. Frontend sends `PATCH /api/tasks/:id { "status": "todo" }`
4. Server updates PG
5. Server detects status → `todo`:
   a. Creates git worktree (`git worktree add ...`)
   b. Creates tmux window cd'd into the worktree
   c. Stores `tmux_session`, `tmux_window`, `git_branch`, `git_worktree_path`
6. Server returns updated task (with all new fields populated)
7. Frontend updates card with new metadata
8. On error: revert card position, show toast

### Drag Task to Done
1. User drags card to "Done"
2. Frontend sends `PATCH /api/tasks/:id { "status": "done" }`
3. Server updates PG, sets `merged_at = now()`
4. Worktree remains for 7 days
5. Card in Done column shows "worktree: 7d left"

### Edit Task in Modal
1. User clicks card → modal opens
2. Modal fetches `GET /api/tasks/:id` for fresh data
3. User edits description → 1s debounce → `PATCH /api/tasks/:id { "description": "..." }`
4. User changes status dropdown → immediate `PATCH`
5. User clicks "Load meetings" → `GET /api/context/meetings?project_key=X&from=...&to=...` → render inline
6. User types command in tmux input → Enter → `POST /api/tmux/send { target, keys }`

### Polling
- `/api/tasks` every 15s (full board refresh)
- Stale data replaced, in-flight edits preserved (don't overwrite a field the user is currently editing)

---

## 10. Config

```ts
// server/config.ts
export const config = {
  db: {
    host: "localhost",
    port: 15432,
    user: "postgres",
    database: "command_center",
    // password from env: COMMAND_CENTER_DB_PASSWORD
  },
  projects: {
    klemtek: {
      tmuxSession: "default",
      repoPath: "<path-to-klemtek-repo>",
      worktreeDir: ".worktrees",
      defaultBranch: "main",
    },
    corban: {
      tmuxSession: "corban",
      repoPath: "<path-to-corban-repo>",
      worktreeDir: ".worktrees",
      defaultBranch: "main",
    },
    urbit: {
      tmuxSession: "urbit",
      repoPath: "<path-to-urbit-repo>",
      worktreeDir: ".worktrees",
      defaultBranch: "main",
    },
  },
  server: {
    port: 3001,
  },
  polling: {
    tasksIntervalMs: 15000,
    tmuxIntervalMs: 10000,
  },
  worktreeCleanup: {
    retentionDays: 7,
    pollIntervalMs: 3600000, // every hour
  },
};
```

---

## 11. Startup

```bash
# Terminal 1: ensure SSH tunnel is up
ssh -N -L <local-port>:localhost:5432 <remote-host-alias>

# Terminal 2: start command center
cd command-center
bun run dev  # starts both vite (5173) + API server (3001)
```

`package.json` scripts:
```json
{
  "scripts": {
    "dev": "concurrently \"bun run server\" \"bun run client\"",
    "server": "bun run --watch server/server.ts",
    "client": "vite",
    "migrate": "bun run migrations/run.ts"
  }
}
```

---

## 12. MVP Milestones

### M1: Foundation
- [ ] Project scaffolding (Vite + Bun, package.json, config)
- [ ] DB migration (new columns + constraint)
- [ ] `server.ts` with PG connection + health endpoint
- [ ] `GET /api/tasks` + `PATCH /api/tasks/:id`

### M2: Kanban Board
- [ ] Render task cards in 6 columns
- [ ] Group by project_key within columns
- [ ] Drag and drop between columns (status change)
- [ ] Card metadata indicators (plan, commits, PR, tests, worktree)
- [ ] Dark theme styling from mockup

### M3: Task Detail Modal
- [ ] Click card → open modal
- [ ] Editable: title, description, status, priority, due_date
- [ ] Display: plan_path, test_results_path, commits, pr_info, worktree path
- [ ] Edit: all metadata fields write back to PG
- [ ] Auto-save description on debounce

### M4: tmux + Git Worktree Integration
- [ ] `POST /api/tmux/send` endpoint
- [ ] `GET /api/tmux/sessions` endpoint
- [ ] Auto-create git worktree on status → todo
- [ ] Auto-create tmux window cd'd into worktree on status → todo
- [ ] Command bar in modal + global command bar
- [ ] Store tmux_session, tmux_window, git_branch, git_worktree_path on task
- [ ] Set `merged_at` on status → done
- [ ] Worktree cleanup job (hourly, removes worktrees 7+ days after merged_at)
- [ ] `POST /api/git/worktree`, `DELETE /api/git/worktree/:taskId`, `GET /api/git/worktrees`

### M5: Focus Bar + Context
- [ ] Focus bar rendering (due this week)
- [ ] Meeting context query from modal
- [ ] Message context query from modal

### M6: Polish
- [ ] Error toasts
- [ ] Loading states
- [ ] Optimistic UI with rollback
- [ ] "Worktree: Xd left" display on Done cards
- [ ] Keyboard shortcuts (optional)
