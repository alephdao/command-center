export const TASK_STATUSES = [
  "backlog",
  "todo",
  "in_progress",
  "review",
  "blocked",
  "done",
] as const;

export const TASK_PRIORITIES = ["high", "medium", "low"] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export type TaskPrInfo = {
  number?: number;
  url?: string;
  status?: string;
} | null;

export type TaskRecord = {
  id: number;
  project_key: string;
  title: string;
  description: string | null;
  assignee_key: string | null;
  assignee_name: string | null;
  priority: string;
  status: TaskStatus;
  due_date: string | null;
  meeting_id: number | null;
  meeting_date: string | null;
  asana_task_id: string | null;
  asana_task_url: string | null;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  plan_path: string | null;
  test_results_path: string | null;
  commits: string[];
  pr_info: TaskPrInfo;
  tmux_session: string | null;
  tmux_window: string | null;
  git_branch: string | null;
  is_pinned: boolean;
};

export type MeetingRecord = {
  id: number;
  project_key: string;
  meeting_date: string;
  participants: string | null;
  summary: string | null;
  transcript_path: string | null;
  analysis_path: string | null;
  key_notes: string | null;
  created_at: string;
  updated_at: string;
};

export type MessageRecord = {
  id: number;
  user_id: string;
  role: string;
  content: string;
  timestamp: string;
};

export type TmuxSessionRecord = {
  session: string;
  windows: Array<{ index: number; name: string; target: string }>;
};

export type TmuxActivityRecord = {
  target: string;
  session: string;
  window: number;
  pane: number;
  current_command: string | null;
  activity_epoch: number;
  preview: string;
  output: string;
};

export type TaskPatchInput = Partial<
  Pick<
    TaskRecord,
    | "title"
    | "description"
    | "status"
    | "priority"
    | "due_date"
    | "plan_path"
    | "test_results_path"
    | "commits"
    | "pr_info"
    | "tmux_session"
    | "tmux_window"
    | "git_branch"
    | "assignee_key"
    | "assignee_name"
    | "project_key"
    | "is_pinned"
  >
>;

export type TaskCreateInput = {
  title: string;
  project_key: string;
  status?: TaskStatus;
  priority?: string;
  due_date?: string | null;
  description?: string | null;
  assignee_key?: string | null;
  assignee_name?: string | null;
  plan_path?: string | null;
  test_results_path?: string | null;
  commits?: string[];
  pr_info?: TaskPrInfo;
  tmux_session?: string | null;
  tmux_window?: string | null;
  git_branch?: string | null;
  is_pinned?: boolean;
};

export type HealthResponse = {
  ok: boolean;
  db: {
    connected: boolean;
    mode: "postgres" | "mock";
    error?: string;
  };
};
