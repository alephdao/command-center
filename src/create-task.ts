import type { TaskStatus } from "./types";

export type TaskDraft = {
  title: string;
  project_key: string;
  status: TaskStatus;
  priority: string;
  due_date: string;
  description: string;
  tmux_session: string;
};

type CreateTaskOptions = {
  open: boolean;
  creating: boolean;
  draft: TaskDraft;
  onToggle: () => void;
  onChange: (patch: Partial<TaskDraft>) => void;
  onCreate: () => Promise<void>;
};

const STATUS_OPTIONS: TaskStatus[] = [
  "backlog",
  "todo",
  "in_progress",
  "review",
  "blocked",
  "done",
];

const PROJECT_OPTIONS = ["klemtek", "corban", "urbit"];

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const renderCreateTask = (container: HTMLElement, options: CreateTaskOptions): void => {
  const panel = document.createElement("section");
  panel.className = "panel";

  panel.innerHTML = `
    <div class="panel-header">
      <span>Create Task</span>
      <div style="display:flex; gap:8px; align-items:center">
        <span class="right">Write to PG immediately</span>
        <button class="button secondary" id="create-toggle">${options.open ? "Close" : "New Task"}</button>
      </div>
    </div>
    <div id="create-body"></div>
  `;

  const toggle = panel.querySelector<HTMLButtonElement>("#create-toggle");
  toggle?.addEventListener("click", options.onToggle);

  if (!options.open) {
    container.replaceChildren(panel);
    return;
  }

  const body = panel.querySelector<HTMLDivElement>("#create-body");
  if (!body) {
    container.replaceChildren(panel);
    return;
  }

  body.className = "create-body";
  body.innerHTML = `
    <div class="create-grid">
      <label class="field">
        <span class="field-label">Title</span>
        <input class="text-input" id="create-title" value="${escapeHtml(options.draft.title)}" placeholder="Task title" />
      </label>

      <label class="field">
        <span class="field-label">Project</span>
        <select class="select-input" id="create-project">
          ${PROJECT_OPTIONS.map(
            (project) =>
              `<option value="${project}" ${project === options.draft.project_key ? "selected" : ""}>${project}</option>`,
          ).join("")}
        </select>
      </label>

      <label class="field">
        <span class="field-label">Status</span>
        <select class="select-input" id="create-status">
          ${STATUS_OPTIONS.map(
            (status) =>
              `<option value="${status}" ${status === options.draft.status ? "selected" : ""}>${status}</option>`,
          ).join("")}
        </select>
      </label>

      <label class="field">
        <span class="field-label">Priority</span>
        <select class="select-input" id="create-priority">
          ${["high", "medium", "low"]
            .map(
              (priority) =>
                `<option value="${priority}" ${priority === options.draft.priority ? "selected" : ""}>${priority}</option>`,
            )
            .join("")}
        </select>
      </label>

      <label class="field">
        <span class="field-label">Due Date</span>
        <input class="date-input" id="create-due-date" type="date" value="${options.draft.due_date}" />
      </label>

      <label class="field">
        <span class="field-label">tmux Session (optional)</span>
        <input class="text-input" id="create-session" value="${escapeHtml(options.draft.tmux_session)}" placeholder="default / corban / urbit" />
      </label>
    </div>

    <label class="field" style="padding: 0 10px 10px 10px">
      <span class="field-label">Description</span>
      <textarea class="text-area" id="create-description" placeholder="Optional context">${escapeHtml(options.draft.description)}</textarea>
    </label>

    <div class="create-actions">
      <button class="button" id="create-submit" ${options.creating ? "disabled" : ""}>${options.creating ? "Creating..." : "Create Task"}</button>
    </div>
  `;

  const bindInput = <T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    selector: string,
    key: keyof TaskDraft,
  ): void => {
    const element = body.querySelector<T>(selector);
    if (!element) {
      return;
    }
    element.addEventListener("input", () => {
      options.onChange({ [key]: element.value } as Partial<TaskDraft>);
    });
    element.addEventListener("change", () => {
      options.onChange({ [key]: element.value } as Partial<TaskDraft>);
    });
  };

  bindInput<HTMLInputElement>("#create-title", "title");
  bindInput<HTMLSelectElement>("#create-project", "project_key");
  bindInput<HTMLSelectElement>("#create-status", "status");
  bindInput<HTMLSelectElement>("#create-priority", "priority");
  bindInput<HTMLInputElement>("#create-due-date", "due_date");
  bindInput<HTMLInputElement>("#create-session", "tmux_session");
  bindInput<HTMLTextAreaElement>("#create-description", "description");

  const submit = body.querySelector<HTMLButtonElement>("#create-submit");
  submit?.addEventListener("click", () => {
    void options.onCreate();
  });

  container.replaceChildren(panel);
};
