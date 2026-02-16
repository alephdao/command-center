import { Pool, type QueryResultRow } from "pg";
import {
  type MeetingRecord,
  type MessageRecord,
  type TaskCreateInput,
  type TaskPatchInput,
  type TaskRecord,
  TASK_PRIORITIES,
  TASK_STATUSES,
} from "../shared/types";
import { config } from "./config";

type TaskFilters = {
  status?: string;
  project_key?: string;
  include_archived?: boolean;
  archived_only?: boolean;
};

type MeetingFilters = {
  project_key?: string;
  from?: string;
  to?: string;
};

type MessageFilters = {
  from?: string;
  to?: string;
  limit?: number;
};

type StoreHealth = {
  connected: boolean;
  mode: "postgres" | "mock";
  error?: string;
};

type DataStore = {
  readonly mode: "postgres" | "mock";
  health: () => Promise<StoreHealth>;
  listTasks: (filters?: TaskFilters) => Promise<TaskRecord[]>;
  getTask: (id: number) => Promise<TaskRecord | null>;
  createTask: (input: TaskCreateInput) => Promise<TaskRecord>;
  patchTask: (id: number, patch: TaskPatchInput) => Promise<TaskRecord | null>;
  archiveTask: (id: number, archived: boolean) => Promise<TaskRecord | null>;
  deleteTask: (id: number) => Promise<boolean>;
  listMeetings: (filters: MeetingFilters) => Promise<MeetingRecord[]>;
  listMessages: (filters: MessageFilters) => Promise<MessageRecord[]>;
};

const buildTaskSelect = (supportsTaskPinning: boolean): string => `
  id,
  project::text as project_key,
  title,
  description,
  null::text as assignee_key,
  assigned_to as assignee_name,
  priority,
  status::text as status,
  due_date::text as due_date,
  null::int as meeting_id,
  null::text as meeting_date,
  null::text as asana_task_id,
  asana_link as asana_task_url,
  null::text as last_synced_at,
  created_at,
  updated_at,
  archived_at,
  plan_path,
  test_results_path,
  coalesce(commits, '[]'::jsonb) as commits,
  pr_info,
  tmux_session,
  tmux_window,
  git_branch,
  ${supportsTaskPinning ? "coalesce(is_pinned, false)" : "false"} as is_pinned
`;

const DB_PROJECT_VALUES = new Set(["klemtek", "corban", "lightning", "rachel", "other", "urbit"]);

const detectTaskPinningColumn = async (pool: Pool): Promise<boolean> => {
  try {
    const result = await pool.query(
      `
        select exists(
          select 1
          from information_schema.columns
          where table_name = 'tasks'
            and column_name = 'is_pinned'
        ) as has_column
      `,
    );
    return Boolean(result.rows[0]?.has_column);
  } catch {
    return false;
  }
};

const dbStatusToUiStatus = (value: string): TaskRecord["status"] => {
  if (value === "doing") {
    return "in_progress";
  }
  if (value === "review") {
    return "review";
  }
  if (TASK_STATUSES.includes(value as TaskRecord["status"])) {
    return value as TaskRecord["status"];
  }
  return "backlog";
};

const uiStatusToDbStatus = (value: string): string => {
  if (value === "in_progress" || value === "review") {
    return "doing";
  }
  if (value === "todo" || value === "backlog" || value === "blocked" || value === "done") {
    return value;
  }
  return "backlog";
};

const dbPriorityToUiPriority = (value: unknown): string => {
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    if (numeric >= 3) {
      return "high";
    }
    if (numeric <= 1) {
      return "low";
    }
    return "medium";
  }

  const text = String(value ?? "medium").toLowerCase();
  if (TASK_PRIORITIES.includes(text as "high" | "medium" | "low")) {
    return text;
  }
  return "medium";
};

const uiPriorityToDbPriority = (value: unknown): number => {
  const text = String(value ?? "medium").toLowerCase();
  if (text === "high") {
    return 3;
  }
  if (text === "low") {
    return 1;
  }
  return 2;
};

const UPDATE_KEYS = new Set<keyof TaskPatchInput>([
  "title",
  "description",
  "status",
  "priority",
  "due_date",
  "plan_path",
  "test_results_path",
  "commits",
  "pr_info",
  "tmux_session",
  "tmux_window",
  "git_branch",
  "assignee_key",
  "assignee_name",
  "project_key",
  "is_pinned",
]);

const FALLBACK_TASKS: TaskRecord[] = [
  {
    id: 1,
    project_key: "klemtek",
    title: "ROI dashboard KPIs",
    description: "Implement top-level KPI cards and trend deltas.",
    assignee_key: null,
    assignee_name: null,
    priority: "high",
    status: "in_progress",
    due_date: "2026-02-16",
    meeting_id: null,
    meeting_date: null,
    asana_task_id: null,
    asana_task_url: null,
    last_synced_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    archived_at: null,
    plan_path: "plans/task-1.md",
    test_results_path: null,
    commits: ["abc1234"],
    pr_info: null,
    tmux_session: "default",
    tmux_window: "default:1",
    git_branch: "feat/roi-kpis",
    is_pinned: false,
  },
  {
    id: 2,
    project_key: "klemtek",
    title: "Transcribe call recordings",
    description: null,
    assignee_key: null,
    assignee_name: null,
    priority: "medium",
    status: "todo",
    due_date: "2026-02-16",
    meeting_id: null,
    meeting_date: null,
    asana_task_id: null,
    asana_task_url: null,
    last_synced_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    archived_at: null,
    plan_path: null,
    test_results_path: null,
    commits: [],
    pr_info: null,
    tmux_session: "default",
    tmux_window: "default:3",
    git_branch: null,
    is_pinned: false,
  },
  {
    id: 3,
    project_key: "corban",
    title: "Corban sync job fix",
    description: "Fix date parsing in synchronization job.",
    assignee_key: null,
    assignee_name: null,
    priority: "high",
    status: "in_progress",
    due_date: "2026-02-19",
    meeting_id: null,
    meeting_date: null,
    asana_task_id: null,
    asana_task_url: null,
    last_synced_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    archived_at: null,
    plan_path: "plans/task-3.md",
    test_results_path: "tests/task-3.json",
    commits: ["def5678"],
    pr_info: null,
    tmux_session: "corban",
    tmux_window: "corban:1",
    git_branch: "fix/sync-dates",
    is_pinned: false,
  },
  {
    id: 4,
    project_key: "klemtek",
    title: "Booking lead time",
    description: "Finalize lead-time metric and submit PR.",
    assignee_key: null,
    assignee_name: null,
    priority: "medium",
    status: "review",
    due_date: "2026-02-19",
    meeting_id: null,
    meeting_date: null,
    asana_task_id: null,
    asana_task_url: null,
    last_synced_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    archived_at: null,
    plan_path: "plans/task-4.md",
    test_results_path: "tests/task-4.json",
    commits: ["abc1234", "def5678"],
    pr_info: {
      number: 47,
      status: "open",
      url: "https://github.com/klemtek/app/pull/47",
    },
    tmux_session: "default",
    tmux_window: "default:2",
    git_branch: "feat/lead-time",
    is_pinned: false,
  },
  {
    id: 5,
    project_key: "corban",
    title: "Corban: fix auth flow",
    description: null,
    assignee_key: null,
    assignee_name: null,
    priority: "medium",
    status: "backlog",
    due_date: null,
    meeting_id: null,
    meeting_date: null,
    asana_task_id: null,
    asana_task_url: null,
    last_synced_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    archived_at: null,
    plan_path: null,
    test_results_path: null,
    commits: [],
    pr_info: null,
    tmux_session: null,
    tmux_window: null,
    git_branch: null,
    is_pinned: false,
  },
  {
    id: 6,
    project_key: "urbit",
    title: "URBIT: data migration",
    description: null,
    assignee_key: null,
    assignee_name: null,
    priority: "low",
    status: "blocked",
    due_date: null,
    meeting_id: null,
    meeting_date: null,
    asana_task_id: null,
    asana_task_url: null,
    last_synced_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    archived_at: null,
    plan_path: null,
    test_results_path: null,
    commits: [],
    pr_info: null,
    tmux_session: null,
    tmux_window: null,
    git_branch: null,
    is_pinned: false,
  },
];

const FALLBACK_MEETINGS: MeetingRecord[] = [
  {
    id: 201,
    project_key: "klemtek",
    meeting_date: "2026-02-14",
    participants: "[\"Owner\", \"Ops\"]",
    summary: "Discussed KPI targets and dashboard metrics for launch.",
    transcript_path: "meetings/2026-02-14/transcript.md",
    analysis_path: "meetings/2026-02-14/analysis.md",
    key_notes: "Need trend deltas + week-over-week signal.",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: 202,
    project_key: "corban",
    meeting_date: "2026-02-13",
    participants: "[\"Owner\", \"Core API\"]",
    summary: "Sync failures traced to timezone/date parsing.",
    transcript_path: "meetings/2026-02-13/transcript.md",
    analysis_path: "meetings/2026-02-13/analysis.md",
    key_notes: "Move all parsing to ISO handling utilities.",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
];

const FALLBACK_MESSAGES: MessageRecord[] = [
  {
    id: 901,
    user_id: "1",
    role: "user",
    content: "Need KPI cards to show delta and trend arrows before demo.",
    timestamp: new Date(Date.now() - 1000 * 60 * 40).toISOString(),
  },
  {
    id: 902,
    user_id: "1",
    role: "user",
    content: "Corban sync bug likely in date parsing for imported rows.",
    timestamp: new Date(Date.now() - 1000 * 60 * 25).toISOString(),
  },
  {
    id: 903,
    user_id: "1",
    role: "assistant",
    content: "Tracking a fix branch and validating test data now.",
    timestamp: new Date(Date.now() - 1000 * 60 * 8).toISOString(),
  },
];

const normalizeTask = (row: QueryResultRow): TaskRecord => {
  const commits = Array.isArray(row.commits)
    ? row.commits.map((item) => String(item))
    : [];

  const prInfo = row.pr_info && typeof row.pr_info === "object" ? row.pr_info : null;

  return {
    id: Number(row.id),
    project_key: String(row.project_key ?? ""),
    title: String(row.title ?? "Untitled task"),
    description: row.description ? String(row.description) : null,
    assignee_key: row.assignee_key ? String(row.assignee_key) : null,
    assignee_name: row.assignee_name ? String(row.assignee_name) : null,
    priority: dbPriorityToUiPriority(row.priority),
    status: dbStatusToUiStatus(String(row.status ?? "backlog")),
    due_date: row.due_date ? String(row.due_date) : null,
    meeting_id: row.meeting_id === null || row.meeting_id === undefined ? null : Number(row.meeting_id),
    meeting_date: row.meeting_date ? String(row.meeting_date) : null,
    asana_task_id: row.asana_task_id ? String(row.asana_task_id) : null,
    asana_task_url: row.asana_task_url ? String(row.asana_task_url) : null,
    last_synced_at: row.last_synced_at ? String(row.last_synced_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    archived_at: row.archived_at ? String(row.archived_at) : null,
    plan_path: row.plan_path ? String(row.plan_path) : null,
    test_results_path: row.test_results_path ? String(row.test_results_path) : null,
    commits,
    pr_info: prInfo,
    tmux_session: row.tmux_session ? String(row.tmux_session) : null,
    tmux_window: row.tmux_window ? String(row.tmux_window) : null,
    git_branch: row.git_branch ? String(row.git_branch) : null,
    is_pinned: Boolean(row.is_pinned),
  };
};

class MockStore implements DataStore {
  readonly mode = "mock" as const;
  private tasks: TaskRecord[];

  constructor(initialTasks: TaskRecord[]) {
    this.tasks = [...initialTasks].sort((a, b) => a.id - b.id);
  }

  async health(): Promise<StoreHealth> {
    return {
      connected: true,
      mode: this.mode,
    };
  }

  async listTasks(filters: TaskFilters = {}): Promise<TaskRecord[]> {
    return this.tasks
      .filter((task) => {
        if (filters.status && task.status !== filters.status) {
          return false;
        }
        if (filters.project_key && task.project_key !== filters.project_key) {
          return false;
        }
        if (filters.archived_only) {
          return Boolean(task.archived_at);
        }
        if (!filters.include_archived && task.archived_at) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.id - a.id)
      .map((task) => ({ ...task }));
  }

  async getTask(id: number): Promise<TaskRecord | null> {
    const task = this.tasks.find((item) => item.id === id);
    return task ? { ...task } : null;
  }

  async createTask(input: TaskCreateInput): Promise<TaskRecord> {
    const maxId = this.tasks.reduce((acc, task) => Math.max(acc, task.id), 0);
    const now = new Date().toISOString();

    const next: TaskRecord = {
      id: maxId + 1,
      title: input.title,
      project_key: input.project_key,
      description: input.description ?? null,
      assignee_key: input.assignee_key ?? null,
      assignee_name: input.assignee_name ?? null,
      priority: input.priority ?? "medium",
      status: input.status ?? "backlog",
      due_date: input.due_date ?? null,
      meeting_id: null,
      meeting_date: null,
      asana_task_id: null,
      asana_task_url: null,
      last_synced_at: null,
      created_at: now,
      updated_at: now,
      archived_at: null,
      plan_path: input.plan_path ?? null,
      test_results_path: input.test_results_path ?? null,
      commits: input.commits ?? [],
      pr_info: input.pr_info ?? null,
      tmux_session: input.tmux_session ?? null,
      tmux_window: input.tmux_window ?? null,
      git_branch: input.git_branch ?? null,
      is_pinned: input.is_pinned ?? false,
    };

    this.tasks.push(next);
    return { ...next };
  }

  async patchTask(id: number, patch: TaskPatchInput): Promise<TaskRecord | null> {
    const idx = this.tasks.findIndex((task) => task.id === id);
    if (idx < 0) {
      return null;
    }

    const current = this.tasks[idx];
    const next: TaskRecord = {
      ...current,
      ...patch,
      commits: patch.commits ?? current.commits,
      pr_info: patch.pr_info === undefined ? current.pr_info : patch.pr_info,
      updated_at: new Date().toISOString(),
    };

    this.tasks[idx] = next;
    return { ...next };
  }

  async archiveTask(id: number, archived: boolean): Promise<TaskRecord | null> {
    const idx = this.tasks.findIndex((task) => task.id === id);
    if (idx < 0) {
      return null;
    }

    const current = this.tasks[idx];
    const next: TaskRecord = {
      ...current,
      archived_at: archived ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    };
    this.tasks[idx] = next;
    return { ...next };
  }

  async deleteTask(id: number): Promise<boolean> {
    const before = this.tasks.length;
    this.tasks = this.tasks.filter((task) => task.id !== id);
    return this.tasks.length < before;
  }

  async listMeetings(filters: MeetingFilters): Promise<MeetingRecord[]> {
    return FALLBACK_MEETINGS.filter((meeting) => {
      if (filters.project_key && meeting.project_key !== filters.project_key) {
        return false;
      }
      if (filters.from && meeting.meeting_date < filters.from) {
        return false;
      }
      if (filters.to && meeting.meeting_date > filters.to) {
        return false;
      }
      return true;
    });
  }

  async listMessages(filters: MessageFilters): Promise<MessageRecord[]> {
    const filtered = FALLBACK_MESSAGES.filter((message) => {
      if (filters.from && message.timestamp < filters.from) {
        return false;
      }
      if (filters.to && message.timestamp > filters.to) {
        return false;
      }
      return true;
    });

    const limit = Math.max(1, Math.min(filters.limit ?? 50, 200));
    return filtered.slice(-limit);
  }
}

class PostgresStore implements DataStore {
  readonly mode = "postgres" as const;
  private readonly pool: Pool;
  private readonly supportsTaskPinning: boolean;
  private readonly taskSelect: string;
  private connectionError: string | undefined;

  constructor(pool: Pool, supportsTaskPinning: boolean) {
    this.pool = pool;
    this.supportsTaskPinning = supportsTaskPinning;
    this.taskSelect = buildTaskSelect(supportsTaskPinning);
  }

  async health(): Promise<StoreHealth> {
    try {
      await this.pool.query("select 1");
      this.connectionError = undefined;
      return {
        connected: true,
        mode: this.mode,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.connectionError = message;
      return {
        connected: false,
        mode: this.mode,
        error: message,
      };
    }
  }

  async listTasks(filters: TaskFilters = {}): Promise<TaskRecord[]> {
    const values: unknown[] = [];
    const where: string[] = [];

    if (filters.status) {
      values.push(uiStatusToDbStatus(filters.status));
      where.push(`status::text = $${values.length}`);
    }
    if (filters.project_key) {
      values.push(filters.project_key);
      where.push(`project::text = $${values.length}`);
    }
    if (filters.archived_only) {
      where.push("archived_at is not null");
    } else if (!filters.include_archived) {
      where.push("archived_at is null");
    }

    const whereSql = where.length > 0 ? ` where ${where.join(" and ")}` : "";
    const query = `select ${this.taskSelect} from tasks${whereSql} order by updated_at desc, id desc`;
    const result = await this.pool.query(query, values);
    return result.rows.map((row) => normalizeTask(row));
  }

  async getTask(id: number): Promise<TaskRecord | null> {
    const result = await this.pool.query(`select ${this.taskSelect} from tasks where id = $1`, [id]);
    if (!result.rows[0]) {
      return null;
    }
    return normalizeTask(result.rows[0]);
  }

  async archiveTask(id: number, archived: boolean): Promise<TaskRecord | null> {
    const result = await this.pool.query(
      `
        update tasks
        set archived_at = ${archived ? "now()" : "null"}, updated_at = now()
        where id = $1
        returning ${this.taskSelect}
      `,
      [id],
    );

    if (!result.rows[0]) {
      return null;
    }

    return normalizeTask(result.rows[0]);
  }

  async deleteTask(id: number): Promise<boolean> {
    const result = await this.pool.query(`delete from tasks where id = $1`, [id]);
    return (result.rowCount ?? 0) > 0;
  }

  async createTask(input: TaskCreateInput): Promise<TaskRecord> {
    const status = uiStatusToDbStatus(String(input.status ?? "backlog"));
    const priority = uiPriorityToDbPriority(input.priority ?? "medium");
    const normalizedProject = input.project_key.trim().toLowerCase();
    const project = DB_PROJECT_VALUES.has(normalizedProject) ? normalizedProject : "other";
    const assignedTo = input.assignee_name ?? input.assignee_key ?? null;

    const values: unknown[] = [
      project,
      input.title,
      input.description ?? null,
      priority,
      status,
      input.due_date ?? null,
      assignedTo,
      input.plan_path ?? null,
      input.test_results_path ?? null,
      JSON.stringify(input.commits ?? []),
      input.pr_info ? JSON.stringify(input.pr_info) : null,
      input.tmux_session ?? null,
      input.tmux_window ?? null,
      input.git_branch ?? null,
    ];

    const columns = [
      "project",
      "title",
      "description",
      "priority",
      "status",
      "due_date",
      "assigned_to",
      "plan_path",
      "test_results_path",
      "commits",
      "pr_info",
      "tmux_session",
      "tmux_window",
      "git_branch",
    ];

    const placeholders = [
      "$1::task_project",
      "$2",
      "$3",
      "$4",
      "$5::task_status",
      "$6",
      "$7",
      "$8",
      "$9",
      "$10::jsonb",
      "$11::jsonb",
      "$12",
      "$13",
      "$14",
    ];

    if (this.supportsTaskPinning) {
      values.push(input.is_pinned ?? false);
      columns.push("is_pinned");
      placeholders.push(`$${values.length}`);
    }

    const result = await this.pool.query(
      `
        insert into tasks (${columns.join(", ")})
        values (${placeholders.join(", ")})
        returning ${this.taskSelect}
      `,
      values,
    );

    return normalizeTask(result.rows[0]);
  }

  async patchTask(id: number, patch: TaskPatchInput): Promise<TaskRecord | null> {
    const entries = Object.entries(patch).filter(([key, value]) => UPDATE_KEYS.has(key as keyof TaskPatchInput) && value !== undefined);
    if (entries.length === 0) {
      return this.getTask(id);
    }

    const values: unknown[] = [];
    const assignments: string[] = [];
    const hasAssigneeName = Object.prototype.hasOwnProperty.call(patch, "assignee_name");
    const hasAssigneeKey = Object.prototype.hasOwnProperty.call(patch, "assignee_key");

    for (const [key, value] of entries) {
      if (key === "is_pinned" && !this.supportsTaskPinning) {
        continue;
      }
      if (key === "assignee_name" || key === "assignee_key") {
        continue;
      }
      if (key === "commits") {
        values.push(JSON.stringify(value));
        assignments.push(`commits = $${values.length}::jsonb`);
        continue;
      }
      if (key === "pr_info") {
        values.push(value === null ? null : JSON.stringify(value));
        assignments.push(`pr_info = $${values.length}::jsonb`);
        continue;
      }
      if (key === "status") {
        values.push(uiStatusToDbStatus(String(value)));
        assignments.push(`status = $${values.length}::task_status`);
        continue;
      }
      if (key === "priority") {
        values.push(uiPriorityToDbPriority(value));
        assignments.push(`priority = $${values.length}`);
        continue;
      }
      if (key === "project_key") {
        if (value === null) {
          values.push(null);
        } else {
          const normalizedProject = String(value).toLowerCase();
          values.push(DB_PROJECT_VALUES.has(normalizedProject) ? normalizedProject : "other");
        }
        assignments.push(`project = $${values.length}::task_project`);
        continue;
      }
      values.push(value);
      assignments.push(`${key} = $${values.length}`);
    }

    if (hasAssigneeName || hasAssigneeKey) {
      const assignee =
        patch.assignee_name !== undefined
          ? patch.assignee_name
          : patch.assignee_key !== undefined
            ? patch.assignee_key
            : null;
      values.push(assignee ?? null);
      assignments.push(`assigned_to = $${values.length}`);
    }

    if (assignments.length === 0) {
      return this.getTask(id);
    }

    values.push(id);
    const idIndex = values.length;

    const result = await this.pool.query(
      `
        update tasks
        set ${assignments.join(", ")}, updated_at = now()
        where id = $${idIndex}
        returning ${this.taskSelect}
      `,
      values,
    );

    if (!result.rows[0]) {
      return null;
    }

    return normalizeTask(result.rows[0]);
  }

  async listMeetings(filters: MeetingFilters): Promise<MeetingRecord[]> {
    const values: unknown[] = [];
    const where: string[] = [];

    if (filters.project_key) {
      values.push(filters.project_key);
      where.push(`project_key = $${values.length}`);
    }
    if (filters.from) {
      values.push(filters.from);
      where.push(`meeting_date >= $${values.length}`);
    }
    if (filters.to) {
      values.push(filters.to);
      where.push(`meeting_date <= $${values.length}`);
    }

    const whereSql = where.length > 0 ? `where ${where.join(" and ")}` : "";
    const query = `
      select id, project_key, meeting_date, participants, summary, transcript_path, analysis_path, key_notes, created_at, updated_at
      from meetings
      ${whereSql}
      order by meeting_date desc, id desc
      limit 100
    `;

    const result = await this.pool.query(query, values);
    return result.rows as MeetingRecord[];
  }

  async listMessages(filters: MessageFilters): Promise<MessageRecord[]> {
    const values: unknown[] = [];
    const where: string[] = [];

    if (filters.from) {
      values.push(filters.from);
      where.push(`timestamp >= $${values.length}`);
    }
    if (filters.to) {
      values.push(filters.to);
      where.push(`timestamp <= $${values.length}`);
    }

    const limit = Math.max(1, Math.min(filters.limit ?? 50, 200));
    values.push(limit);
    const limitIndex = values.length;

    const whereSql = where.length > 0 ? `where ${where.join(" and ")}` : "";

    const query = `
      select id, user_id::text, role, content, timestamp
      from conversation_messages
      ${whereSql}
      order by timestamp desc, id desc
      limit $${limitIndex}
    `;

    const result = await this.pool.query(query, values);
    return result.rows as MessageRecord[];
  }
}

export const createDataStore = async (): Promise<DataStore> => {
  if (config.useMockData) {
    return new MockStore(FALLBACK_TASKS);
  }

  const pool = new Pool({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    database: config.db.database,
    password: config.db.password,
    ssl: config.db.ssl ? { rejectUnauthorized: false } : undefined,
    max: 8,
  });

  const healthStore = new PostgresStore(pool, true);
  const health = await healthStore.health();

  if (!health.connected) {
    return new MockStore(FALLBACK_TASKS);
  }

  const supportsTaskPinning = await detectTaskPinningColumn(pool);
  if (!supportsTaskPinning) {
    console.warn("[db] tasks.is_pinned column missing; run `bun run migrate` to enable task pinning.");
  }

  return new PostgresStore(pool, supportsTaskPinning);
};

export type { DataStore, MessageFilters, MeetingFilters, StoreHealth, TaskFilters };
