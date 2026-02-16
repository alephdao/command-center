import { dueTag } from "./date-utils";
import type { TaskRecord, TaskStatus } from "./types";

const COLUMNS: Array<{ status: TaskStatus; label: string }> = [
  { status: "backlog", label: "Backlog" },
  { status: "todo", label: "Todo" },
  { status: "in_progress", label: "In Progress" },
  { status: "review", label: "Review" },
  { status: "blocked", label: "Blocked" },
  { status: "done", label: "Done" },
];

type KanbanOptions = {
  tasks: TaskRecord[];
  selectedTaskId: number | null;
  onSelectTask: (taskId: number) => void;
  onOpenTask: (taskId: number) => void;
  onMoveTask: (taskId: number, status: TaskStatus) => Promise<void>;
};

const sortByUrgency = (tasks: TaskRecord[]): TaskRecord[] => {
  const priorityWeight: Record<string, number> = {
    high: 3,
    medium: 2,
    low: 1,
  };

  return [...tasks].sort((a, b) => {
    const aDue = a.due_date ? new Date(`${a.due_date}T00:00:00`).getTime() : Number.MAX_SAFE_INTEGER;
    const bDue = b.due_date ? new Date(`${b.due_date}T00:00:00`).getTime() : Number.MAX_SAFE_INTEGER;

    if (aDue !== bDue) {
      return aDue - bDue;
    }

    return (priorityWeight[b.priority] ?? 0) - (priorityWeight[a.priority] ?? 0);
  });
};

const buildCardTags = (task: TaskRecord): string[] => {
  const tags: string[] = [];

  if (task.tmux_session) {
    tags.push(`<span class="tag tag-session">${task.tmux_session}</span>`);
  }

  if (task.git_branch) {
    tags.push(`<span class="tag tag-branch">${task.git_branch}</span>`);
  }

  if (task.plan_path) {
    tags.push('<span class="tag tag-plan">plan</span>');
  }

  if (task.test_results_path) {
    tags.push('<span class="tag tag-tests">tests</span>');
  }

  if (task.commits.length > 0) {
    tags.push(`<span class="tag tag-commits">commits ${task.commits.length}</span>`);
  }

  if (task.pr_info?.number) {
    tags.push(`<span class="tag tag-pr">PR #${task.pr_info.number}</span>`);
  }

  const due = dueTag(task.due_date);
  if (due) {
    const klass = due.kind === "overdue" ? "tag-overdue" : "tag-due-today";
    tags.push(`<span class="tag ${klass}">${due.label}</span>`);
  }

  return tags;
};

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const renderKanban = (container: HTMLElement, options: KanbanOptions): void => {
  const panel = document.createElement("section");
  panel.className = "panel";

  const total = options.tasks.length;

  panel.innerHTML = `
    <div class="panel-header">
      <span>Tasks</span>
      <span class="right">${total} total</span>
    </div>
    <div class="kanban"></div>
  `;

  const grid = panel.querySelector<HTMLDivElement>(".kanban");
  if (!grid) {
    container.replaceChildren(panel);
    return;
  }

  for (const column of COLUMNS) {
    const tasks = sortByUrgency(options.tasks.filter((task) => task.status === column.status));

    const col = document.createElement("div");
    col.className = "kanban-col";

    col.innerHTML = `
      <div class="kanban-col-header">
        <span>${column.label}</span>
        <span class="col-count">${tasks.length}</span>
      </div>
      <div class="kanban-col-body"></div>
    `;

    const body = col.querySelector<HTMLDivElement>(".kanban-col-body");
    if (!body) {
      continue;
    }

    col.addEventListener("dragover", (event) => {
      event.preventDefault();
      col.classList.add("drag-over");
    });

    col.addEventListener("dragleave", () => {
      col.classList.remove("drag-over");
    });

    col.addEventListener("drop", (event) => {
      event.preventDefault();
      col.classList.remove("drag-over");
      const idText = event.dataTransfer?.getData("text/task-id");
      if (!idText) {
        return;
      }
      const taskId = Number(idText);
      if (!Number.isInteger(taskId)) {
        return;
      }
      void options.onMoveTask(taskId, column.status);
    });

    if (tasks.length === 0) {
      const empty = document.createElement("div");
      empty.className = "card-empty";
      empty.textContent = "No tasks";
      body.append(empty);
      grid.append(col);
      continue;
    }

    const grouped = new Map<string, TaskRecord[]>();
    for (const task of tasks) {
      const key = task.tmux_session ?? task.project_key;
      if (!grouped.has(key)) {
        grouped.set(key, []);
      }
      grouped.get(key)?.push(task);
    }

    for (const [groupName, groupTasks] of grouped.entries()) {
      const wrapper = document.createElement("div");
      wrapper.className = "session-group";

      const label = document.createElement("div");
      label.className = "session-label";
      label.textContent = groupName;
      wrapper.append(label);

      for (const task of groupTasks) {
        const card = document.createElement("article");
        card.className = `card${options.selectedTaskId === task.id ? " selected" : ""}`;
        card.draggable = true;

        card.addEventListener("dragstart", (event) => {
          event.dataTransfer?.setData("text/task-id", String(task.id));
          event.dataTransfer?.setDragImage(card, 40, 20);
          card.classList.add("dragging");
        });

        card.addEventListener("dragend", () => {
          card.classList.remove("dragging");
        });

        card.addEventListener("click", () => {
          options.onSelectTask(task.id);
          options.onOpenTask(task.id);
        });

        const tags = buildCardTags(task).join("");

        card.innerHTML = `
          <div class="card-title">${escapeHtml(task.title)}</div>
          <div class="card-tags">${tags}</div>
          <div class="card-subtle">${escapeHtml(task.project_key)}${
            task.tmux_window ? ` - ${escapeHtml(task.tmux_window)}` : ""
          }</div>
        `;

        wrapper.append(card);
      }

      body.append(wrapper);
    }

    grid.append(col);
  }

  container.replaceChildren(panel);
};
