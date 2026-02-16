import { formatFocusDue, parseIsoDate } from "./date-utils";
import type { TaskRecord } from "./types";

type PinnedBarOptions = {
  tasks: TaskRecord[];
  onOpenTask: (taskId: number) => void;
  onTogglePin: (taskId: number, pinned: boolean) => Promise<void>;
};

const STATUS_DOT_CLASS: Record<TaskRecord["status"], string> = {
  backlog: "dot-backlog",
  todo: "dot-todo",
  in_progress: "dot-in_progress",
  review: "dot-review",
  blocked: "dot-blocked",
  done: "dot-done",
};

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");

const sortPinnedTasks = (tasks: TaskRecord[]): TaskRecord[] =>
  [...tasks].sort((a, b) => {
    const aDate = parseIsoDate(a.due_date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const bDate = parseIsoDate(b.due_date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    if (aDate !== bDate) {
      return aDate - bDate;
    }

    const aUpdated = new Date(a.updated_at).getTime();
    const bUpdated = new Date(b.updated_at).getTime();
    return bUpdated - aUpdated;
  });

export const renderPinnedBar = (container: HTMLElement, options: PinnedBarOptions): void => {
  const pinnedTasks = sortPinnedTasks(
    options.tasks.filter((task) => task.is_pinned && !task.archived_at && task.status !== "done"),
  );

  const panel = document.createElement("section");
  panel.className = "panel";

  panel.innerHTML = `
    <div class="panel-header pinned-header">
      <span>Pinned Tasks</span>
      <span class="right">${pinnedTasks.length} pinned</span>
    </div>
    <div class="pinned-list"></div>
  `;

  const list = panel.querySelector<HTMLDivElement>(".pinned-list");
  if (!list) {
    container.replaceChildren(panel);
    return;
  }

  if (pinnedTasks.length === 0) {
    const empty = document.createElement("div");
    empty.className = "pinned-empty";
    empty.textContent = "No pinned tasks yet. Pin any card to keep it at the top.";
    list.append(empty);
    container.replaceChildren(panel);
    return;
  }

  for (const task of pinnedTasks) {
    const item = document.createElement("article");
    item.className = "pinned-item";

    const openButton = document.createElement("button");
    openButton.type = "button";
    openButton.className = "pinned-main";
    openButton.addEventListener("click", () => options.onOpenTask(task.id));
    openButton.innerHTML = `
      <span class="focus-dot ${STATUS_DOT_CLASS[task.status]}"></span>
      <span class="pinned-title">${escapeHtml(task.title)}</span>
      <span class="pinned-meta">${escapeHtml(task.project_key)}${task.due_date ? ` - ${escapeHtml(formatFocusDue(task.due_date))}` : " - no due"}</span>
    `;

    const pinButton = document.createElement("button");
    pinButton.type = "button";
    pinButton.className = "button secondary tiny pinned-toggle";
    pinButton.textContent = "Unpin";
    pinButton.addEventListener("click", async (event) => {
      event.stopPropagation();
      pinButton.disabled = true;
      try {
        await options.onTogglePin(task.id, false);
      } finally {
        pinButton.disabled = false;
      }
    });

    item.append(openButton, pinButton);
    list.append(item);
  }

  container.replaceChildren(panel);
};
