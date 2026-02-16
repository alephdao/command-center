# Command Center

Local dashboard for managing coding tasks across projects, with tmux-aware task routing and a Kanban UI.

## What It Does

- Shows tasks in a Kanban board (`backlog`, `todo`, `in_progress`, `review`, `blocked`, `done`)
- Lets you create/edit/archive tasks
- Shows recent tmux activity and available sessions/windows
- Sends commands/messages to a task's tmux target
- Loads contextual data from meetings/messages endpoints
- Supports mock mode (default) or real Postgres mode

## Stack

- Bun + Express API (`server/`)
- Vite + vanilla TypeScript frontend (`src/`)
- Postgres via `pg`
- tmux integration via CLI commands (`tmux send-keys`, `list-sessions`, `list-windows`, `capture-pane`)

## Quick Start (Mock Mode)

1. Install dependencies:
   ```bash
   bun install
   ```
2. Copy env file:
   ```bash
   cp .env.example .env
   ```
3. Start API + frontend:
   ```bash
   bun run dev
   ```
4. Open `http://localhost:5173`

Mock mode is enabled by default (`COMMAND_CENTER_USE_MOCK=true`), so no database is required for first run.

## Real Database Mode

1. Update `.env`:
   - `COMMAND_CENTER_USE_MOCK=false`
   - `COMMAND_CENTER_DB_HOST`
   - `COMMAND_CENTER_DB_PORT`
   - `COMMAND_CENTER_DB_NAME`
   - `COMMAND_CENTER_DB_USER`
   - `COMMAND_CENTER_DB_PASSWORD`
2. Run migrations:
   ```bash
   bun run migrate
   ```
3. Start:
   ```bash
   bun run dev
   ```

If your DB is only reachable through SSH, open a tunnel first (example):
```bash
ssh -N -L <local-port>:localhost:5432 <remote-host-alias>
```

## Project and tmux Mapping

These env vars control where tmux windows are created and which working directory they use:

- `COMMAND_CENTER_PROJECT_KLEMTEK_SESSION`
- `COMMAND_CENTER_PROJECT_KLEMTEK_PATH`
- `COMMAND_CENTER_PROJECT_CORBAN_SESSION`
- `COMMAND_CENTER_PROJECT_CORBAN_PATH`
- `COMMAND_CENTER_PROJECT_URBIT_SESSION`
- `COMMAND_CENTER_PROJECT_URBIT_PATH`

If a path is empty, tmux window creation still works, but no `-c <path>` is passed.

## Scripts

- `bun run dev` - run API + client
- `bun run server:dev` - API in watch mode
- `bun run client:dev` - Vite dev server
- `bun run client:build` - production build
- `bun run migrate` - apply migrations
- `bun run typecheck` - TypeScript check
- `bun run test:e2e` - Playwright smoke test

## Public Sharing Checklist

- Keep `.env` out of git (`.gitignore` already covers it)
- Use `.env.example` placeholders only (no real credentials)
- Verify no personal paths remain in committed files
- Sanity-scan before publishing:
  ```bash
  rg -n --hidden --glob '!node_modules/**' --glob '!.git/**' '(?i)(password|secret|token|api[_-]?key|/Users/|private key|hetzner)'
  ```

## Notes

- This app is intended for local/private operation (localhost API + UI).
- tmux integration requires `tmux` installed and reachable in PATH.
