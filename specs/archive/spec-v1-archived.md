# Command Center — Spec

## What This Is

A terminal-native dashboard that gives cross-project visibility into task status, agent activity, and git state — all backed by the existing Postgres database on remote host. Must run in tmux and allow instant teleportation into any agent's session/pane. Everything is driven by the `tasks` table — no separate goals/priorities concept.

## Data Sources

| Source | How | Details |
|--------|-----|---------|
| **Postgres** | Configured via `COMMAND_CENTER_DB_*` env vars (optionally through SSH tunnel) | `tasks` table (status enum: backlog/todo/in_progress/review/blocked/done) |
| **tmux** | `tmux list-sessions`, `tmux list-windows`, `tmux list-panes`, `tmux capture-pane` | All active sessions, windows, panes, and their recent output |
| **git** | `git status`, `git branch`, `git log`, `git worktree list` | Per-repo: branch, worktree path, dirty state, last commit |
| **Processes** | `pgrep` / pane content pattern matching | Detect which panes are running Claude Code, Codex, Gemini CLI, etc. |

## Layout (Top to Bottom)

### 1. Focus Bar (top)

```
┌─ TODAY (Sun Feb 16) ─────────────────────────────────────────── due this week ┐
│  ▸ Klemtek frontend changes               in_progress  P:high   due: today   │
│  ▸ Transcription pipeline                  todo         P:high   due: today   │
│  ▸ Corban sync job fix                     in_progress  P:med    due: Wed     │
│  ▸ Demo prep: plumber deck                 todo         P:high   due: Fri     │
└───────────────────────────────────────────────────────────────────────────────┘
```

- **Source**: `tasks` table filtered by `due_date <= end_of_week` and `status NOT IN ('done')`, ordered by `due_date ASC, priority DESC`
- Tasks due today appear first, then rest of week
- Shows status, priority, and due date inline
- Same tasks appear in the kanban below — this is just a filtered "what matters now" view

### 2. Agent Feed (live agents)

```
┌─ AGENTS ──────────────────────────────────────────────────────────────────────┐
│  ● claude   klemtek:1.0    roi_dash/src/components  Working    2m ago  [Enter]│
│  ● claude   klemtek:2.0    calltracking_dash/src    Idle       5m ago  [Enter]│
│  ● claude   corban:1.0     app/server/jobs          Thinking   <1m    [Enter]│
│  ○ codex    klemtek:3.1    agent-dave/              Awaiting   8m ago  [Enter]│
│  ○ —        urbit:1.0      (no agent)               Shell      —      [Enter]│
└───────────────────────────────────────────────────────────────────────────────┘
```

- **Columns**: agent type, tmux `session:window.pane`, working directory (relative), status, last activity, jump key
- **Status detection**: Parse last N lines of pane output for known patterns:
  - Claude Code: `❯` (idle), `⏳` / spinner (working), `?` (awaiting input)
  - Codex: similar heuristics
- **Jump**: Press a key (number or Enter on selected row) → `tmux switch-client -t session:window.pane`
- **Refresh**: Poll every 5-10 seconds

### 3. Activity Stream (recent agent actions)

```
┌─ ACTIVITY ────────────────────────────────────────────────────────────────────┐
│  14:32  klemtek:1.0  claude  Edited app/roi_dash/src/components/kpi-card.tsx  │
│  14:31  klemtek:1.0  claude  Read 3 files in src/components/                  │
│  14:28  corban:1.0   claude  Committed: "fix: date parsing in sync job"       │
│  14:25  klemtek:2.0  claude  Created PR #47: "Add booking lead time metric"   │
│  14:20  klemtek:3.1  codex   Waiting for user input...                        │
└───────────────────────────────────────────────────────────────────────────────┘
```

- **Source**: `tmux capture-pane` diffs — compare snapshots to detect new tool calls, commits, file edits
- Alternatively: parse Claude Code's JSONL logs (`~/.claude/projects/*/logs/`) if available
- Shows timestamp, tmux location, agent, and a one-line summary of the action
- Scrollable, most recent at top

### 4. Kanban Board (task tracking)

```
┌─ BACKLOG ────────┬─ TODO ───────────┬─ IN PROGRESS ─────┬─ REVIEW ──────────┬─ DONE ──────────┐
│                  │                  │                    │                   │                 │
│ Corban: fix auth │ Transcribe all   │ ROI dash KPIs      │ Booking lead time │ Schema migrate  │
│   P:high         │ call recordings  │   klemtek:1.0      │   klemtek:2.0     │   ✓ abc1234     │
│                  │   P:high         │   feat/roi-kpis    │   feat/lead-time  │   merged main   │
│ Agent Dave:      │   due: today     │   worktree: /wt/1  │   PR #47          │                 │
│ streaming resp   │                  │   last: 2m ago     │   worktree: /wt/2 │ New customer    │
│   P:medium       │ Demo prep:       │                    │                   │ flag migration  │
│                  │ plumber deck     │ Corban sync job     │                   │   ✓ def5678     │
│                  │   due: Fri       │   corban:1.0        │                   │   merged main   │
│                  │                  │   fix/sync-dates    │                   │                 │
└──────────────────┴──────────────────┴────────────────────┴───────────────────┴─────────────────┘
```

- **Source**: `tasks` table in Postgres
- **Columns map to status enum**: backlog → todo → in_progress → blocked → done
  - Add `review` status (or use `blocked` with a flag) for PR review stage
- **Per card shows**:
  - Task title + priority
  - tmux session:window (if an agent is working on it)
  - Git branch name
  - Worktree path (if using worktrees)
  - Last commit hash (short)
  - PR number/link (if exists)
  - Due date (if set)
- **Writes back to Postgres**: Moving a card updates `tasks.status`
- **Git enrichment**: For in_progress/review tasks, run `git log -1 --oneline` in the relevant worktree to get latest commit

## DB Schema Changes Needed

### Extend `tasks` table

```sql
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS git_branch VARCHAR(200);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS git_worktree_path TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS git_repo VARCHAR(200);        -- e.g. "klemtek", "corban"
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS git_last_commit VARCHAR(40);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS git_pr_number INTEGER;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS tmux_session VARCHAR(100);    -- e.g. "klemtek:1.0"
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS project_key VARCHAR(50);      -- if not already present
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS due_date DATE;                -- for focus bar filtering
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS priority VARCHAR(10) DEFAULT 'medium';  -- high, medium, low

-- Update status enum to include 'review'
-- Current: backlog, todo, in_progress, blocked, done
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS ck_tasks_status;
ALTER TABLE tasks ADD CONSTRAINT ck_tasks_status
  CHECK (status IN ('backlog', 'todo', 'in_progress', 'review', 'blocked', 'done'));
```


## Technical Approach Options

### Option A: TUI app (Rust/Go) — Recommended

Build a terminal UI using **ratatui** (Rust) or **bubbletea** (Go). Runs inside a tmux pane itself.

**Pros**:
- Native tmux integration (can call `tmux switch-client` directly)
- Fast, low resource usage
- Keyboard-driven (j/k navigation, Enter to jump, m to move cards)
- Can poll tmux + git + Postgres on a timer
- Feels native in your existing tmux workflow

**Cons**:
- More work to build from scratch
- Need to handle Postgres connection (SSH tunnel must be up)

### Option B: Local web dashboard (Next.js/HTML)

Serve a local web page that polls a lightweight API.

**Pros**:
- Richer UI (drag-and-drop kanban, colors, etc.)
- Easier to iterate on styling
- Could reuse your existing Next.js patterns

**Cons**:
- Can't directly `tmux switch-client` from a browser — would need a helper script or websocket bridge
- Extra process to run (API server)
- Feels disconnected from the terminal workflow

### Option C: Hybrid — TUI dashboard + tmux status bar

Use a simple TUI for the kanban + agent feed, and put priorities in the tmux status bar.

**Pros**:
- Priorities always visible (status bar)
- Kanban gets full screen when needed
- Minimal overhead

**Cons**:
- Status bar space is limited
- Two things to configure

### Recommendation: Option A (TUI)

A ratatui or bubbletea TUI that:
1. Connects to Postgres via the SSH tunnel (or bundles an SSH tunnel)
2. Polls tmux state every 5s
3. Polls git status in known repo directories every 30s
4. Renders all 4 sections in a single terminal
5. Keyboard shortcuts: `1-9` jump to agent, `Tab` switch kanban columns, `m` move task, `d` set due date, `p` set priority, `r` refresh

## Feasibility Assessment

| Feature | Feasible? | How |
|---------|-----------|-----|
| Read tasks from Postgres | ✅ Yes | Direct SQL via SSH tunnel, already working |
| Write task status back | ✅ Yes | UPDATE query on status column |
| Detect tmux sessions/agents | ✅ Yes | `tmux list-*` commands + pane content parsing |
| Jump to tmux pane | ✅ Yes | `tmux select-window` / `tmux select-pane` / `tmux switch-client` |
| Get git branch/worktree | ✅ Yes | `git branch --show-current`, `git worktree list` per repo |
| Get last commit per branch | ✅ Yes | `git log -1 --oneline` per worktree |
| Detect agent type in pane | ⚠️ Heuristic | Parse `tmux capture-pane` output for Claude/Codex patterns |
| Activity stream | ⚠️ Heuristic | Diff `capture-pane` snapshots or parse agent log files |
| Real-time agent output | ⚠️ Partial | `capture-pane` gives last N lines, not streaming |

## Existing Tools That Could Accelerate This

- **NTM** (`brew install dicklesworthstone/tap/ntm`) — Already does agent detection + tmux pane management + jump-to-agent. Could be extended or used as a component.
- **TmuxCC** (`cargo install tmuxcc`) — Tree view of all tmux sessions with agent detection. Good for the Agent Feed section.
- **Git-Dash** (`github.com/jvm/git-dash`) — Multi-repo git status TUI. Could be used for the git enrichment part.
- **ratatui** / **bubbletea** — TUI frameworks if building custom.

## MVP Scope

1. **Focus bar**: Query tasks with upcoming due dates, show filtered "what matters now" view
2. **Agent feed**: Poll tmux, detect agents, show status, allow jump-to-pane
3. **Kanban**: Connect to Postgres, render cards by status, allow status changes via keyboard
4. **Git enrichment**: For each in-progress task, show branch + last commit from the matching repo/worktree

Skip activity stream for MVP — it's the hardest to get right and lowest ROI initially.

## File Structure

```
command-center/
├── spec.md              # this file
├── config.toml          # repo paths, DB connection, tmux session names
└── src/                 # TUI application
```

## Config Example

```toml
[database]
host = "localhost"
port = 15432
user = "postgres"
dbname = "command_center"
# password from env var COMMAND_CENTER_DB_PASSWORD

[repos]
klemtek = "<path-to-klemtek-repo>"
corban = "<path-to-corban-repo>"
urbit = "<path-to-urbit-repo>"

[tmux]
poll_interval_seconds = 5
agent_patterns = ["claude", "codex", "gemini"]
```
