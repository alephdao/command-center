import type {
  MeetingRecord,
  MessageRecord,
  TaskPatchInput,
  TaskRecord,
  TaskStatus,
  TmuxSessionRecord,
} from "./types";
import { sessionFromTarget } from "./tmux-target";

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
  tmuxSessions: TmuxSessionRecord[];
  onClose: () => void;
  onPatch: (taskId: number, patch: TaskPatchInput) => Promise<void>;
  onSendTmux: (
    task: TaskRecord,
    command: string,
    targetOverride?: string,
  ) => Promise<{ target: string }>;
  onCreateTmuxWindow: (
    session: string,
    name: string,
    projectKey: string,
  ) => Promise<{ session: string; target: string; bootstrapped: boolean }>;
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

type TaskDraftValues = {
  title: string;
  status: TaskStatus;
  priority: string;
  due_date: string;
  project_key: string;
  tmux_session: string;
  tmux_window: string;
  assignee_key: string;
  assignee_name: string;
  description: string;
  plan_path: string;
  test_results_path: string;
  git_branch: string;
};

type TaskDraftState = {
  values: TaskDraftValues;
  dirty: boolean;
  saving: boolean;
};

const contextByTask = new Map<number, ContextState>();
const draftByTask = new Map<number, TaskDraftState>();

const toDraftValues = (task: TaskRecord): TaskDraftValues => ({
  title: task.title,
  status: task.status,
  priority: task.priority,
  due_date: task.due_date ?? "",
  project_key: task.project_key,
  tmux_session: task.tmux_session ?? "",
  tmux_window: task.tmux_window ?? "",
  assignee_key: task.assignee_key ?? "",
  assignee_name: task.assignee_name ?? "",
  description: task.description ?? "",
  plan_path: task.plan_path ?? "",
  test_results_path: task.test_results_path ?? "",
  git_branch: task.git_branch ?? "",
});

const getDraftState = (task: TaskRecord): TaskDraftState => {
  const existing = draftByTask.get(task.id);
  if (!existing) {
    const next: TaskDraftState = {
      values: toDraftValues(task),
      dirty: false,
      saving: false,
    };
    draftByTask.set(task.id, next);
    return next;
  }

  if (!existing.dirty && !existing.saving) {
    existing.values = toDraftValues(task);
  }

  return existing;
};

const trimNullable = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const normalizeWindowTarget = (sessionValue: string, windowValue: string): string | null => {
  const session = trimNullable(sessionValue);
  const window = trimNullable(windowValue);
  if (!window) {
    return null;
  }

  if (window.includes(":")) {
    return window;
  }

  return session ? `${session}:${window}` : window;
};

const resolveTargetFromDraft = (draft: TaskDraftValues): string | null => {
  const windowTarget = normalizeWindowTarget(draft.tmux_session, draft.tmux_window);
  if (windowTarget) {
    return windowTarget;
  }
  return trimNullable(draft.tmux_session);
};

const buildPatchFromDraft = (task: TaskRecord, draft: TaskDraftValues): TaskPatchInput => {
  const patch: TaskPatchInput = {};

  const title = draft.title.trim() || task.title;
  if (title !== task.title) {
    patch.title = title;
  }
  if (draft.status !== task.status) {
    patch.status = draft.status;
  }
  if (draft.priority !== task.priority) {
    patch.priority = draft.priority;
  }

  const dueDate = draft.due_date.trim() || null;
  if (dueDate !== (task.due_date ?? null)) {
    patch.due_date = dueDate;
  }

  const project = draft.project_key.trim() || task.project_key;
  if (project !== task.project_key) {
    patch.project_key = project;
  }

  const session = trimNullable(draft.tmux_session);
  if (session !== (task.tmux_session ?? null)) {
    patch.tmux_session = session;
  }

  const windowValue = trimNullable(draft.tmux_window);
  if (windowValue !== (task.tmux_window ?? null)) {
    patch.tmux_window = windowValue;
  }

  const assigneeKey = trimNullable(draft.assignee_key);
  if (assigneeKey !== (task.assignee_key ?? null)) {
    patch.assignee_key = assigneeKey;
  }

  const assigneeName = trimNullable(draft.assignee_name);
  if (assigneeName !== (task.assignee_name ?? null)) {
    patch.assignee_name = assigneeName;
  }

  const description = trimNullable(draft.description);
  if (description !== (task.description ?? null)) {
    patch.description = description;
  }

  const planPath = trimNullable(draft.plan_path);
  if (planPath !== (task.plan_path ?? null)) {
    patch.plan_path = planPath;
  }

  const testPath = trimNullable(draft.test_results_path);
  if (testPath !== (task.test_results_path ?? null)) {
    patch.test_results_path = testPath;
  }

  const branch = trimNullable(draft.git_branch);
  if (branch !== (task.git_branch ?? null)) {
    patch.git_branch = branch;
  }

  return patch;
};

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
  const context = getContextState(task.id);
  const draftState = getDraftState(task);
  const draft = draftState.values;
  const resolvedTarget = resolveTargetFromDraft(draft);
  const knownTmuxSessions = Array.from(
    new Set(
      options.tmuxSessions
        .map((record) => record.session.trim())
        .filter((session) => session.length > 0),
    ),
  ).sort();

  modal.innerHTML = `
    <div class="modal-panel">
      <div class="modal-top">
        <input class="text-input" id="task-title" value="${escapeHtml(draft.title)}" />
        <div class="modal-actions">
          <span class="save-state ${draftState.dirty ? "dirty" : ""}" id="task-save-state">
            ${draftState.dirty ? "Unsaved changes" : "Saved"}
          </span>
          <button class="button tiny" id="task-save" ${draftState.dirty ? "" : "disabled"}>
            ${draftState.saving ? "Saving..." : "Save"}
          </button>
          <button class="button secondary tiny" id="task-pin">${task.is_pinned ? "Unpin" : "Pin"}</button>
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
                `<option value="${status}" ${draft.status === status ? "selected" : ""}>${status}</option>`,
            ).join("")}
          </select>
        </label>

        <label class="field">
          <span class="field-label">Priority</span>
          <select class="select-input" id="task-priority">
            ${PRIORITIES.map(
              (priority) =>
                `<option value="${priority}" ${draft.priority === priority ? "selected" : ""}>${priority}</option>`,
            ).join("")}
          </select>
        </label>

        <label class="field">
          <span class="field-label">Due Date</span>
          <input class="date-input" id="task-due-date" type="date" value="${draft.due_date}" />
        </label>

        <label class="field">
          <span class="field-label">Project</span>
          <input class="text-input" id="task-project" value="${escapeHtml(draft.project_key)}" />
        </label>

        <label class="field">
          <span class="field-label">tmux Session</span>
          <input class="text-input" id="task-session" list="task-session-options" value="${escapeHtml(draft.tmux_session)}" />
          <datalist id="task-session-options">
            ${knownTmuxSessions
              .map((session) => `<option value="${escapeHtml(session)}"></option>`)
              .join("")}
          </datalist>
        </label>

        <label class="field">
          <span class="field-label">tmux Window</span>
          <input class="text-input" id="task-window" value="${escapeHtml(draft.tmux_window)}" placeholder="default:2 or 2" />
        </label>

        <label class="field">
          <span class="field-label">Assignee Key</span>
          <input class="text-input" id="task-assignee-key" value="${escapeHtml(draft.assignee_key)}" />
        </label>

        <label class="field">
          <span class="field-label">Assignee Name</span>
          <input class="text-input" id="task-assignee-name" value="${escapeHtml(draft.assignee_name)}" />
        </label>
      </div>

      <section class="section">
        <div class="section-title">tmux Target</div>
        <div class="row">
          <div class="row-label">Existing Window</div>
          <select class="select-input" id="task-window-existing"></select>
          <button class="button secondary" id="task-window-attach-existing">Attach</button>
        </div>
        <div class="row">
          <div class="row-label">New Window</div>
          <input class="text-input" id="task-window-new-name" placeholder="Optional name (defaults to task title)" />
          <button class="button secondary" id="task-window-create">Create + Attach</button>
        </div>
      </section>

      <section class="section">
        <div class="section-title">Description</div>
        <textarea class="text-area" id="task-description">${escapeHtml(draft.description)}</textarea>
      </section>

      <section class="section">
        <div class="section-title">Artifacts</div>
        <div class="row">
          <div class="row-label">Plan Path</div>
          <input class="text-input" id="task-plan" value="${escapeHtml(draft.plan_path)}" />
          <button class="button secondary" id="task-plan-clear">Clear</button>
        </div>
        <div class="row">
          <div class="row-label">Test Results</div>
          <input class="text-input" id="task-tests" value="${escapeHtml(draft.test_results_path)}" />
          <button class="button secondary" id="task-tests-clear">Clear</button>
        </div>
        <div class="row">
          <div class="row-label">Branch</div>
          <input class="text-input" id="task-branch" value="${escapeHtml(draft.git_branch)}" />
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
          <span class="target-chip ${resolvedTarget ? "" : "no-target"}" id="task-target-chip">${escapeHtml(
            resolvedTarget ?? "no target",
          )}</span>
          <input class="text-input" id="modal-cmd-input" placeholder="Type command and press Enter" />
          <button class="button" id="modal-cmd-send">Send</button>
        </div>
      </section>
    </div>
  `;

  const saveButton = modal.querySelector<HTMLButtonElement>("#task-save");
  const saveStateLabel = modal.querySelector<HTMLSpanElement>("#task-save-state");
  const closeButton = modal.querySelector<HTMLButtonElement>("#modal-close");
  const targetChip = modal.querySelector<HTMLSpanElement>("#task-target-chip");
  const sessionInput = modal.querySelector<HTMLInputElement>("#task-session");
  const windowInput = modal.querySelector<HTMLInputElement>("#task-window");
  const existingWindowSelect = modal.querySelector<HTMLSelectElement>("#task-window-existing");
  const attachExistingButton = modal.querySelector<HTMLButtonElement>("#task-window-attach-existing");
  const newWindowNameInput = modal.querySelector<HTMLInputElement>("#task-window-new-name");
  const createWindowButton = modal.querySelector<HTMLButtonElement>("#task-window-create");

  const renderSaveState = (): void => {
    if (saveButton) {
      saveButton.disabled = !draftState.dirty || draftState.saving;
      saveButton.textContent = draftState.saving ? "Saving..." : "Save";
    }
    if (saveStateLabel) {
      saveStateLabel.textContent = draftState.saving
        ? "Saving..."
        : draftState.dirty
          ? "Unsaved changes"
          : "Saved";
      saveStateLabel.classList.toggle("dirty", draftState.dirty);
      saveStateLabel.classList.toggle("saving", draftState.saving);
    }
  };

  const markDirty = (): void => {
    draftState.dirty = true;
    renderSaveState();
  };

  const renderTargetChip = (): void => {
    if (!targetChip) {
      return;
    }

    const target = resolveTargetFromDraft(draftState.values);
    targetChip.textContent = target ?? "no target";
    targetChip.classList.toggle("no-target", !target);
  };

  const syncAttachExistingButton = (): void => {
    if (!attachExistingButton || !existingWindowSelect) {
      return;
    }
    attachExistingButton.disabled = !existingWindowSelect.value.trim();
  };

  const syncExistingWindowOptions = (): void => {
    if (!existingWindowSelect) {
      return;
    }

    const session = trimNullable(draftState.values.tmux_session);
    const sessionRecord = session
      ? options.tmuxSessions.find((record) => record.session === session)
      : null;
    const windows = sessionRecord?.windows ?? [];
    const currentTarget = normalizeWindowTarget(draftState.values.tmux_session, draftState.values.tmux_window);
    const knownTargets = new Set<string>();
    const optionRows: string[] = [];

    if (!session) {
      optionRows.push('<option value="">Set tmux session first</option>');
    } else if (windows.length === 0) {
      optionRows.push('<option value="">No windows found for this session</option>');
    } else {
      optionRows.push('<option value="">Select existing window</option>');
    }

    for (const window of windows) {
      knownTargets.add(window.target);
      optionRows.push(
        `<option value="${escapeHtml(window.target)}">${escapeHtml(`${window.target} (${window.name})`)}</option>`,
      );
    }

    if (currentTarget && !knownTargets.has(currentTarget)) {
      optionRows.push(
        `<option value="${escapeHtml(currentTarget)}">${escapeHtml(`${currentTarget} (current)`)}</option>`,
      );
    }

    existingWindowSelect.innerHTML = optionRows.join("");
    existingWindowSelect.value = currentTarget ?? "";
    syncAttachExistingButton();
  };

  const saveDraft = async (manual: boolean): Promise<boolean> => {
    if (draftState.saving) {
      return false;
    }
    if (!draftState.dirty) {
      return true;
    }

    const patch = buildPatchFromDraft(task, draftState.values);
    draftState.saving = true;
    renderSaveState();

    try {
      if (Object.keys(patch).length > 0) {
        await options.onPatch(task.id, patch);
      }
      draftState.dirty = false;
      if (manual) {
        options.onToast("Task saved.");
      }
      return true;
    } catch (error) {
      options.onToast(error instanceof Error ? error.message : String(error), "error");
      return false;
    } finally {
      draftState.saving = false;
      renderSaveState();
    }
  };

  const closeWithAutoSave = async (): Promise<void> => {
    const saved = await saveDraft(false);
    if (!saved) {
      return;
    }
    draftByTask.delete(task.id);
    options.onClose();
  };

  closeButton?.addEventListener("click", () => {
    void closeWithAutoSave();
  });
  saveButton?.addEventListener("click", () => {
    void saveDraft(true);
  });

  const archiveButton = modal.querySelector<HTMLButtonElement>("#task-archive");
  archiveButton?.addEventListener("click", async () => {
    const archiveNext = !task.archived_at;
    const label = archiveNext ? "archive" : "restore";
    if (!window.confirm(`Are you sure you want to ${label} this task?`)) {
      return;
    }
    const saved = await saveDraft(false);
    if (!saved) {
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
      void closeWithAutoSave();
    }
  });

  const trackField = (
    selector: string,
    eventName: "input" | "change",
    apply: (value: string) => void,
  ): void => {
    const input = modal.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      selector,
    );
    if (!input) {
      return;
    }

    input.addEventListener(eventName, () => {
      apply(input.value);
      markDirty();
    });
  };

  trackField("#task-title", "input", (value) => {
    draftState.values.title = value;
  });
  trackField("#task-status", "change", (value) => {
    draftState.values.status = value as TaskStatus;
  });
  trackField("#task-priority", "change", (value) => {
    draftState.values.priority = value;
  });
  trackField("#task-due-date", "change", (value) => {
    draftState.values.due_date = value;
  });
  trackField("#task-project", "input", (value) => {
    draftState.values.project_key = value;
  });
  trackField("#task-session", "input", (value) => {
    draftState.values.tmux_session = value;
  });
  trackField("#task-window", "input", (value) => {
    draftState.values.tmux_window = value;
  });
  trackField("#task-assignee-key", "input", (value) => {
    draftState.values.assignee_key = value;
  });
  trackField("#task-assignee-name", "input", (value) => {
    draftState.values.assignee_name = value;
  });
  trackField("#task-plan", "input", (value) => {
    draftState.values.plan_path = value;
  });
  trackField("#task-tests", "input", (value) => {
    draftState.values.test_results_path = value;
  });
  trackField("#task-branch", "input", (value) => {
    draftState.values.git_branch = value;
  });
  trackField("#task-description", "input", (value) => {
    draftState.values.description = value;
  });

  sessionInput?.addEventListener("input", () => {
    renderTargetChip();
    syncExistingWindowOptions();
  });

  windowInput?.addEventListener("input", () => {
    renderTargetChip();
    syncExistingWindowOptions();
  });

  existingWindowSelect?.addEventListener("change", () => {
    syncAttachExistingButton();
  });

  attachExistingButton?.addEventListener("click", () => {
    const selected = existingWindowSelect?.value.trim();
    if (!selected) {
      options.onToast("Choose an existing tmux window first.", "error");
      return;
    }

    const parsedSession = sessionFromTarget(selected);
    if (parsedSession) {
      draftState.values.tmux_session = parsedSession;
      if (sessionInput) {
        sessionInput.value = parsedSession;
      }
    }
    draftState.values.tmux_window = selected;
    if (windowInput) {
      windowInput.value = selected;
    }

    markDirty();
    renderTargetChip();
    syncExistingWindowOptions();
    options.onToast(`Attached to ${selected}`);
  });

  createWindowButton?.addEventListener("click", async () => {
    if (createWindowButton.disabled) {
      return;
    }

    const session = trimNullable(draftState.values.tmux_session);
    if (!session) {
      options.onToast("Set tmux session first.", "error");
      sessionInput?.focus();
      return;
    }

    const windowName =
      trimNullable(newWindowNameInput?.value ?? "") ?? trimNullable(draftState.values.title) ?? "task";
    const projectKey = trimNullable(draftState.values.project_key) ?? task.project_key;

    createWindowButton.disabled = true;
    createWindowButton.textContent = "Creating...";
    if (newWindowNameInput) {
      newWindowNameInput.disabled = true;
    }

    try {
      const created = await options.onCreateTmuxWindow(session, windowName, projectKey);
      draftState.values.tmux_session = created.session;
      draftState.values.tmux_window = created.target;
      if (sessionInput) {
        sessionInput.value = created.session;
      }
      if (windowInput) {
        windowInput.value = created.target;
      }
      if (newWindowNameInput) {
        newWindowNameInput.value = "";
      }

      markDirty();
      renderTargetChip();
      syncExistingWindowOptions();
      options.onToast(`Created and attached ${created.target}`);
    } catch (error) {
      options.onToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      createWindowButton.disabled = false;
      createWindowButton.textContent = "Create + Attach";
      if (newWindowNameInput) {
        newWindowNameInput.disabled = false;
      }
    }
  });

  const clearPlan = modal.querySelector<HTMLButtonElement>("#task-plan-clear");
  const planInput = modal.querySelector<HTMLInputElement>("#task-plan");
  clearPlan?.addEventListener("click", () => {
    if (!planInput) {
      return;
    }
    planInput.value = "";
    draftState.values.plan_path = "";
    markDirty();
  });

  const clearTests = modal.querySelector<HTMLButtonElement>("#task-tests-clear");
  const testsInput = modal.querySelector<HTMLInputElement>("#task-tests");
  clearTests?.addEventListener("click", () => {
    if (!testsInput) {
      return;
    }
    testsInput.value = "";
    draftState.values.test_results_path = "";
    markDirty();
  });

  renderTargetChip();
  syncExistingWindowOptions();
  renderSaveState();

  const patchImmediately = async (patch: TaskPatchInput): Promise<void> => {
    try {
      await options.onPatch(task.id, patch);
    } catch (error) {
      options.onToast(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const pinToggleButton = modal.querySelector<HTMLButtonElement>("#task-pin");
  pinToggleButton?.addEventListener("click", async () => {
    await patchImmediately({ is_pinned: !task.is_pinned });
  });

  const addCommitButton = modal.querySelector<HTMLButtonElement>("#task-add-commit");
  const commitInput = modal.querySelector<HTMLInputElement>("#task-commit-input");

  addCommitButton?.addEventListener("click", async () => {
    const value = commitInput?.value.trim();
    if (!value) {
      return;
    }

    const commits = [...task.commits, value];
    await patchImmediately({ commits });
  });

  const savePr = modal.querySelector<HTMLButtonElement>("#task-save-pr");
  savePr?.addEventListener("click", async () => {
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
      await patchImmediately({ pr_info: null });
      return;
    }

    await patchImmediately({ pr_info: prInfo });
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

    const target = resolveTargetFromDraft(draftState.values);
    if (!target) {
      options.onToast("Task has no tmux target.", "error");
      return;
    }

    sendButton!.disabled = true;

    try {
      const result = await options.onSendTmux(task, command, target);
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
