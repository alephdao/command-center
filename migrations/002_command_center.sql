ALTER TABLE tasks ADD COLUMN IF NOT EXISTS plan_path TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS test_results_path TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS commits JSONB DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS pr_info JSONB;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS tmux_session VARCHAR(100);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS tmux_window VARCHAR(100);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS git_branch VARCHAR(200);

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS ck_tasks_status;
ALTER TABLE tasks ADD CONSTRAINT ck_tasks_status
  CHECK (status::text IN ('backlog', 'todo', 'doing', 'in_progress', 'review', 'blocked', 'done'));
