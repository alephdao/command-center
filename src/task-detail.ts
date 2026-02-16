import type {
  MeetingRecord,
  MessageRecord,
  TaskPatchInput,
  TaskRecord,
  TaskStatus,
} from "./types";
import { resolveTaskTarget } from "./tmux-target";

const STATUSES: TaskStatus[] = [
  "backlog",
  "todo",
  "in_progress",
  "review",
  "blocked",
  "done",
];

const PRIORITIES = ["high", "medium", "low"];

type TaskDetailOptions = {
  task: TaskRecord | null;
  visible: boolean;
  onClose: () => void;
  onPatch: (taskId: number, patch: TaskPatchInput) => Promise<void>;
  onSendTmux: (task: TaskRecord, command: string) => Promise<{ target: string }>;
  onArchive: (taskId: number, archived: boolean) => Promise<void>;
  onDelete: (taskId: number) => Promise<void>;
  onLoadMeetings: (task: TaskRecord) => Promise<MeetingRecord[]>;
  onLoadMessages: (task: TaskRecord) => Promise<MessageRecord[]>;
  onToast: (message: string, kind?: "error") => void;
};

type ContextState = {
  meetings: MeetingRecord[];
  messages: MessageRecord[];
  loadingMeetings: boolean;
  loadingMessages: boolean;
};

const contextByTask = new Map<number, ContextState>();

const getContextState = (taskId: number): ContextState => {
  if (!contextByTask.has(taskId)) {
    contextByTask.set(taskId, {
      meetings: [],
      messages: [],
      loadingMeetings: false,
      loadingMessages: false,
    });
  }

  return contextByTask.get(taskId)!;
};

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");

const serializeMeetings = (meetings: MeetingRecord[]): string => {
  if (meetings.length === 0) {
    return '<div class="empty-state">No meeting context loaded.</div>';
  }

  return meetings
    .map(
      (meeting) => `
        <article class="context-card">
          <div class="context-title">${escapeHtml(meeting.meeting_date)} - ${escapeHtml(meeting.project_key)}</div>
          <div>${escapeHtml(meeting.summary ?? "(no summary)")}</div>
          <div class="empty-state">${escapeHtml(meeting.key_notes ?? "")}</div>
        </article>
      `,
    )
    .join("");
};

const serializeMessages = (messages: MessageRecord[]): string => {
  if (messages.length === 0) {
    return '<div class="empty-state">No message context loaded.</div>';
  }

  return messages
    .map(
      (message) => `
        <article class="context-card">
          <div class="context-title">${escapeHtml(message.role)} - ${escapeHtml(new Date(message.timestamp).toLocaleString())}</div>
          <div>${escapeHtml(message.content)}</div>
        </article>
      `,
    )
    .join("");
};

export const renderTaskDetail = (container: HTMLElement, options: TaskDetailOptions): void => {
  const modal = document.createElement("div");
  modal.className = `modal${options.visible ? " visible" : ""}`;

  if (!options.visible || !options.task) {
    container.replaceChildren(modal);
    return;
  }

  const task = options.task;
  const resolvedTarget = resolveTaskTarget(task);
  const context = getContextState(task.id);

  modal.innerHTML = `
    <div class="modal-panel">
      <div class="modal-top">
        <input class="text-input" id="task-title" value="${escapeHtml(task.title)}" />
        <div style="display:flex; gap:8px; align-items:center">
          <button class="button secondary tiny" id="task-archive">${task.archived_at ? "Unarchive" : "Archive"}</button>
          <button class="button danger tiny" id="task-delete">Delete</button>
          <button class="modal-close" id="modal-close" aria-label="Close">x</button>
        </div>
      </div>

      <div class="meta-grid">
        <label class="field">
          <span class="field-label">Status</span>
          <select class="select-input" id="task-status">
            ${STATUSES.map(
              (status) =>
                `<option value="${status}" ${task.status === status ? "selected" : ""}>${status}</option>`,
            ).join("")}
          </select>
        </label>

        <label class="field">
          <span class="field-label">Priority</span>
          <select class="select-input" id="task-priority">
            ${PRIORITIES.map(
              (priority) =>
                `<option value="${priority}" ${task.priority === priority ? "selected" : ""}>${priority}</option>`,
            ).join("")}
          </select>
        </label>

        <label class="field">
          <span class="field-label">Due Date</span>
          <input class="date-input" id="task-due-date" type="date" value="${task.due_date ?? ""}" />
        </label>

        <label class="field">
          <span class="field-label">Project</span>
          <input class="text-input" id="task-project" value="${escapeHtml(task.project_key)}" />
        </label>

        <label class="field">
          <span class="field-label">tmux Session</span>
          <input class="text-input" id="task-session" value="${escapeHtml(task.tmux_session ?? "")}" />
        </label>

        <label class="field">
          <span class="field-label">tmux Window</span>
          <input class="text-input" id="task-window" value="${escapeHtml(task.tmux_window ?? "")}" />
        </label>

        <label class="field">
          <span class="field-label">Assignee Key</span>
          <input class="text-input" id="task-assignee-key" value="${escapeHtml(task.assignee_key ?? "")}" />
        </label>

        <label class="field">
          <span class="field-label">Assignee Name</span>
          <input class="text-input" id="task-assignee-name" value="${escapeHtml(task.assignee_name ?? "")}" />
        </label>
      </div>

      <section class="section">
        <div class="section-title">Description</div>
        <textarea class="text-area" id="task-description">${escapeHtml(task.description ?? "")}</textarea>
      </section>

      <section class="section">
        <div class="section-title">Artifacts</div>
        <div class="row">
          <div class="row-label">Plan Path</div>
          <input class="text-input" id="task-plan" value="${escapeHtml(task.plan_path ?? "")}" />
          <button class="button secondary" id="task-plan-clear">Clear</button>
        </div>
        <div class="row">
          <div class="row-label">Test Results</div>
          <input class="text-input" id="task-tests" value="${escapeHtml(task.test_results_path ?? "")}" />
          <button class="button secondary" id="task-tests-clear">Clear</button>
        </div>
        <div class="row">
          <div class="row-label">Branch</div>
          <input class="text-input" id="task-branch" value="${escapeHtml(task.git_branch ?? "")}" />
          <span></span>
        </div>
      </section>

      <section class="section">
        <div class="section-title">Commits</div>
        <div class="item-list" id="commit-list">
          ${
            task.commits.length > 0
              ? task.commits
                  .map((commit) => `<div class="item-chip">${escapeHtml(commit)}</div>`)
                  .join("")
              : '<div class="empty-state">No commits yet.</div>'
          }
        </div>
        <div class="row" style="margin-top:8px">
          <div class="row-label">Add Commit SHA</div>
          <input class="text-input" id="task-commit-input" placeholder="abc1234" />
          <button class="button secondary" id="task-add-commit">Add</button>
        </div>
      </section>

      <section class="section">
        <div class="section-title">Pull Request</div>
        <div class="row">
          <div class="row-label">PR Number</div>
          <input class="text-input" id="task-pr-number" value="${task.pr_info?.number ?? ""}" />
          <span></span>
        </div>
        <div class="row">
          <div class="row-label">PR URL</div>
          <input class="text-input" id="task-pr-url" value="${escapeHtml(task.pr_info?.url ?? "")}" />
          <span></span>
        </div>
        <div class="row">
          <div class="row-label">PR Status</div>
          <input class="text-input" id="task-pr-status" value="${escapeHtml(task.pr_info?.status ?? "")}" />
          <button class="button secondary" id="task-save-pr">Save PR</button>
        </div>
      </section>

      <section class="section">
        <div class="section-title">Context</div>
        <div style="display:flex; gap:8px; margin-bottom:8px">
          <button class="button secondary" id="load-meetings">${context.loadingMeetings ? "Loading meetings..." : "Load meetings"}</button>
          <button class="button secondary" id="load-messages">${context.loadingMessages ? "Loading messages..." : "Load messages"}</button>
        </div>
        <div class="context-grid">
          <div id="meeting-context">${serializeMeetings(context.meetings)}</div>
          <div id="message-context">${serializeMessages(context.messages)}</div>
        </div>
      </section>

      <section class="section">
        <div class="section-title">tmux Command</div>
        <div class="modal-tmux">
          <span class="target-chip ${resolvedTarget ? "" : "no-target"}">${escapeHtml(resolvedTarget ?? "no target")}</span>
          <input class="text-input" id="modal-cmd-input" placeholder="Type command and press Enter" />
          <button class="button" id="modal-cmd-send">Send</button>
        </div>
      </section>
    </div>
  `;

  const closeButton = modal.querySelector<HTMLButtonElement>("#modal-close");
  closeButton?.addEventListener("click", options.onClose);

  const archiveButton = modal.querySelector<HTMLButtonElement>("#task-archive");
  archiveButton?.addEventListener("click", async () => {
    const archiveNext = !task.archived_at;
    const label = archiveNext ? "archive" : "restore";
    if (!window.confirm(`Are you sure you want to ${label} this task?`)) {
      return;
    }
    await options.onArchive(task.id, archiveNext);
  });

  const deleteButton = modal.querySelector<HTMLButtonElement>("#task-delete");
  deleteButton?.addEventListener("click", async () => {
    if (!window.confirm("Delete this task permanently from Postgres? This cannot be undone.")) {
      return;
    }
    await options.onDelete(task.id);
  });

  modal.addEventListener("click", (event) => {
    if (event.target === modal) {
      options.onClose();
    }
  });

  const patchField = (selector: string, makePatch: (value: string) => TaskPatchInput): void => {
    const input = modal.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
    if (!input) {
      return;
    }

    input.addEventListener("change", () => {
      void options.onPatch(task.id, makePatch(input.value));
    });

    if (input instanceof HTMLInputElement && input.type === "text") {
      input.addEventListener("blur", () => {
        void options.onPatch(task.id, makePatch(input.value));
      });
    }
  };

  patchField("#task-title", (value) => ({ title: value.trim() || task.title }));
  patchField("#task-status", (value) => ({ status: value as TaskStatus }));
  patchField("#task-priority", (value) => ({ priority: value }));
  patchField("#task-due-date", (value) => ({ due_date: value || null }));
  patchField("#task-project", (value) => ({ project_key: value || task.project_key }));
  patchField("#task-session", (value) => ({ tmux_session: value || null }));
  patchField("#task-window", (value) => ({ tmux_window: value || null }));
  patchField("#task-assignee-key", (value) => ({ assignee_key: value || null }));
  patchField("#task-assignee-name", (value) => ({ assignee_name: value || null }));
  patchField("#task-plan", (value) => ({ plan_path: value || null }));
  patchField("#task-tests", (value) => ({ test_results_path: value || null }));
  patchField("#task-branch", (value) => ({ git_branch: value || null }));

  const clearPlan = modal.querySelector<HTMLButtonElement>("#task-plan-clear");
  clearPlan?.addEventListener("click", () => {
    void options.onPatch(task.id, { plan_path: null });
  });

  const clearTests = modal.querySelector<HTMLButtonElement>("#task-tests-clear");
  clearTests?.addEventListener("click", () => {
    void options.onPatch(task.id, { test_results_path: null });
  });

  const description = modal.querySelector<HTMLTextAreaElement>("#task-description");
  if (description) {
    let timer: number | undefined;

    const save = (): void => {
      const value = description.value;
      void options.onPatch(task.id, { description: value || null });
    };

    description.addEventListener("input", () => {
      if (timer) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(save, 1000);
    });

    description.addEventListener("blur", () => {
      if (timer) {
        window.clearTimeout(timer);
      }
      save();
    });
  }

  const addCommitButton = modal.querySelector<HTMLButtonElement>("#task-add-commit");
  const commitInput = modal.querySelector<HTMLInputElement>("#task-commit-input");

  addCommitButton?.addEventListener("click", () => {
    const value = commitInput?.value.trim();
    if (!value) {
      return;
    }

    const commits = [...task.commits, value];
    void options.onPatch(task.id, { commits });
  });

  const savePr = modal.querySelector<HTMLButtonElement>("#task-save-pr");
  savePr?.addEventListener("click", () => {
    const prNumberInput = modal.querySelector<HTMLInputElement>("#task-pr-number");
    const prUrlInput = modal.querySelector<HTMLInputElement>("#task-pr-url");
    const prStatusInput = modal.querySelector<HTMLInputElement>("#task-pr-status");

    const number = prNumberInput?.value.trim();
    const url = prUrlInput?.value.trim() ?? "";
    const status = prStatusInput?.value.trim() ?? "";

    const prInfo = {
      number: number ? Number(number) : undefined,
      url: url || undefined,
      status: status || undefined,
    };

    if (!prInfo.number && !prInfo.url && !prInfo.status) {
      void options.onPatch(task.id, { pr_info: null });
      return;
    }

    void options.onPatch(task.id, { pr_info: prInfo });
  });

  const loadMeetings = modal.querySelector<HTMLButtonElement>("#load-meetings");
  loadMeetings?.addEventListener("click", async () => {
    const state = getContextState(task.id);
    state.loadingMeetings = true;
    renderTaskDetail(container, options);

    try {
      state.meetings = await options.onLoadMeetings(task);
    } catch (error) {
      options.onToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      state.loadingMeetings = false;
      renderTaskDetail(container, options);
    }
  });

  const loadMessages = modal.querySelector<HTMLButtonElement>("#load-messages");
  loadMessages?.addEventListener("click", async () => {
    const state = getContextState(task.id);
    state.loadingMessages = true;
    renderTaskDetail(container, options);

    try {
      state.messages = await options.onLoadMessages(task);
    } catch (error) {
      options.onToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      state.loadingMessages = false;
      renderTaskDetail(container, options);
    }
  });

  const sendButton = modal.querySelector<HTMLButtonElement>("#modal-cmd-send");
  const cmdInput = modal.querySelector<HTMLInputElement>("#modal-cmd-input");

  const sendTmux = async (): Promise<void> => {
    const command = cmdInput?.value.trim() ?? "";
    if (!command) {
      return;
    }

    const target = resolveTaskTarget(task);
    if (!target) {
      options.onToast("Task has no tmux target.", "error");
      return;
    }

    sendButton!.disabled = true;

    try {
      const result = await options.onSendTmux(task, command);
      options.onToast(`Sent to ${result.target}`);
      if (cmdInput) {
        cmdInput.value = "";
      }
    } catch (error) {
      options.onToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      sendButton!.disabled = false;
    }
  };

  sendButton?.addEventListener("click", () => {
    void sendTmux();
  });

  cmdInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void sendTmux();
    }
  });

  container.replaceChildren(modal);
};
