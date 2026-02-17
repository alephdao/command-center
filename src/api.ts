import type {
  MeetingRecord,
  MessageRecord,
  TaskCreateInput,
  TaskPatchInput,
  TaskRecord,
  TmuxActivityRecord,
  TmuxSessionRecord,
} from "./types";

type JsonError = {
  error?: string;
};

const withQuery = (path: string, query: Record<string, string | undefined>): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value) {
      params.set(key, value);
    }
  }

  const queryString = params.toString();
  return queryString ? `${path}?${queryString}` : path;
};

const fetchJson = async <T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> => {
  const response = await fetch(input, {
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const body = (await response.json()) as T & JsonError;

  if (!response.ok) {
    throw new Error(body.error ?? `Request failed: ${response.status}`);
  }

  return body;
};

type SendTmuxPayload = {
  keys: string;
  target?: string;
  task_id?: number;
};

type SendTmuxResponse = {
  ok: true;
  target: string;
  task?: TaskRecord;
  created_window?: boolean;
};

type OpenTmuxResponse = {
  ok: true;
  target: string;
  app: string;
};

type StopTmuxResponse = {
  ok: true;
  target: string;
};

type CreateTmuxWindowPayload = {
  session: string;
  name: string;
  project_key?: string;
};

type CreateTmuxWindowResponse = {
  ok: true;
  session: string;
  target: string;
  bootstrapped: boolean;
};

export const api = {
  listTasks: async (filters: { status?: string; project_key?: string } = {}): Promise<TaskRecord[]> => {
    const body = await fetchJson<{ tasks: TaskRecord[] }>(withQuery("/api/tasks", filters));
    return body.tasks;
  },

  getTask: async (id: number): Promise<TaskRecord> => {
    const body = await fetchJson<{ task: TaskRecord }>(`/api/tasks/${id}`);
    return body.task;
  },

  createTask: async (input: TaskCreateInput): Promise<TaskRecord> => {
    const body = await fetchJson<{ task: TaskRecord }>("/api/tasks", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return body.task;
  },

  patchTask: async (id: number, patch: TaskPatchInput): Promise<TaskRecord> => {
    const body = await fetchJson<{ task: TaskRecord }>(`/api/tasks/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    return body.task;
  },

  archiveTask: async (id: number, archived: boolean): Promise<TaskRecord> => {
    const body = await fetchJson<{ task: TaskRecord }>(`/api/tasks/${id}/archive`, {
      method: "POST",
      body: JSON.stringify({ archived }),
    });
    return body.task;
  },

  deleteTask: async (id: number): Promise<void> => {
    await fetchJson<{ ok: true }>(`/api/tasks/${id}`, {
      method: "DELETE",
    });
  },

  listMeetings: async (filters: {
    project_key?: string;
    from?: string;
    to?: string;
  }): Promise<MeetingRecord[]> => {
    const body = await fetchJson<{ meetings: MeetingRecord[] }>(
      withQuery("/api/context/meetings", filters),
    );
    return body.meetings;
  },

  listMessages: async (filters: {
    from?: string;
    to?: string;
    limit?: number;
  }): Promise<MessageRecord[]> => {
    const body = await fetchJson<{ messages: MessageRecord[] }>(
      withQuery("/api/context/messages", {
        from: filters.from,
        to: filters.to,
        limit: filters.limit ? String(filters.limit) : undefined,
      }),
    );
    return body.messages;
  },

  sendTmuxCommand: async (payload: SendTmuxPayload): Promise<SendTmuxResponse> => {
    return fetchJson<SendTmuxResponse>("/api/tmux/send", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  listTmuxSessions: async (): Promise<TmuxSessionRecord[]> => {
    const body = await fetchJson<{ sessions: TmuxSessionRecord[] }>("/api/tmux/sessions");
    return body.sessions;
  },

  createTmuxWindow: async (payload: CreateTmuxWindowPayload): Promise<CreateTmuxWindowResponse> => {
    return fetchJson<CreateTmuxWindowResponse>("/api/tmux/create-window", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  listTmuxActivity: async (limit = 5, lines = 24): Promise<TmuxActivityRecord[]> => {
    const body = await fetchJson<{ activities: TmuxActivityRecord[] }>(
      withQuery("/api/tmux/activity", {
        limit: String(limit),
        lines: String(lines),
      }),
    );
    return body.activities;
  },

  openTmuxTarget: async (target: string): Promise<OpenTmuxResponse> => {
    return fetchJson<OpenTmuxResponse>("/api/tmux/open", {
      method: "POST",
      body: JSON.stringify({ target }),
    });
  },

  stopTmuxTarget: async (target: string): Promise<StopTmuxResponse> => {
    return fetchJson<StopTmuxResponse>("/api/tmux/stop", {
      method: "POST",
      body: JSON.stringify({ target }),
    });
  },

  openDevChat: async (): Promise<OpenTmuxResponse> => {
    return fetchJson<OpenTmuxResponse>("/api/dev-chat/open", {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  sendDevChat: async (message: string): Promise<{ ok: true; target: string }> => {
    return fetchJson<{ ok: true; target: string }>("/api/dev-chat/send", {
      method: "POST",
      body: JSON.stringify({ message }),
    });
  },

  stopDevChat: async (): Promise<{ ok: true; target: string }> => {
    return fetchJson<{ ok: true; target: string }>("/api/dev-chat/stop", {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  getDevChatOutput: async (lines?: number): Promise<{ output: string; target: string }> => {
    return fetchJson<{ output: string; target: string }>(
      withQuery("/api/dev-chat/output", {
        lines: lines ? String(lines) : undefined,
      }),
    );
  },
};
