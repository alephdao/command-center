import { dueTag, inThisWeek, isDueToday, isOverdue, parseIsoDate } from "./date-utils";
import type { TaskRecord, TaskStatus } from "./types";

const COLUMNS: Array<{ status: TaskStatus; label: string }> = [
  { status: "backlog", label: "Backlog" },
  { status: "todo", label: "Todo" },
  { status: "in_progress", label: "In Progress" },
  { status: "review", label: "Review" },
  { status: "blocked", label: "Blocked" },
  { status: "done", label: "Done" },
];

const PRIORITY_WEIGHT: Record<string, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

const UNASSIGNED_FILTER = "__unassigned__";

export type BoardSortMode = "manual" | "due_date" | "priority" | "newest" | "oldest";
export type BoardDueFilter = "all" | "overdue" | "today" | "this_week";
export type BoardPreset = "all" | "overdue" | "blocked" | "this_week" | "custom";

type KanbanOptions = {
  tasks: TaskRecord[];
  selectedTaskId: number | null;
  searchQuery: string;
  projectFilter: string;
  assigneeFilter: string;
  dueFilter: BoardDueFilter;
  blockedOnly: boolean;
  sortMode: BoardSortMode;
  activePreset: BoardPreset;
  onSearchChange: (query: string) => void;
  onProjectFilterChange: (project: string) => void;
  onAssigneeFilterChange: (assignee: string) => void;
  onDueFilterChange: (filter: BoardDueFilter) => void;
  onBlockedOnlyChange: (blocked: boolean) => void;
  onSortModeChange: (sort: BoardSortMode) => void;
  onApplyPreset: (preset: Exclude<BoardPreset, "custom">) => void;
  onSelectTask: (taskId: number) => void;
  onOpenTask: (taskId: number) => void;
  onMoveTask: (taskId: number, status: TaskStatus) => Promise<void>;
  onTogglePin: (taskId: number, pinned: boolean) => Promise<void>;
};

const PRESETS: Array<{ id: Exclude<BoardPreset, "custom">; label: string }> = [
  { id: "all", label: "All" },
  { id: "overdue", label: "Overdue" },
  { id: "blocked", label: "Blocked" },
  { id: "this_week", label: "This Week" },
];

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");

const getAssigneeValue = (task: TaskRecord): string =>
  (task.assignee_name ?? task.assignee_key ?? "").trim() || UNASSIGNED_FILTER;

const getAssigneeLabel = (assignee: string): string =>
  assignee === UNASSIGNED_FILTER ? "Unassigned" : assignee;

const normalizeSearch = (query: string): string => query.trim().toLowerCase();

const matchesDueFilter = (task: TaskRecord, filter: BoardDueFilter): boolean => {
  if (filter === "all") {
    return true;
  }

  const dueDate = parseIsoDate(task.due_date);
  if (!dueDate) {
    return false;
  }

  if (filter === "overdue") {
    return isOverdue(dueDate);
  }

  if (filter === "today") {
    return isDueToday(dueDate);
  }

  return inThisWeek(task.due_date);
};

const matchesFilters = (task: TaskRecord, options: KanbanOptions): boolean => {
  if (options.blockedOnly && task.status !== "blocked") {
    return false;
  }

  if (options.projectFilter !== "all" && task.project_key !== options.projectFilter) {
    return false;
  }

  if (options.assigneeFilter !== "all" && getAssigneeValue(task) !== options.assigneeFilter) {
    return false;
  }

  if (!matchesDueFilter(task, options.dueFilter)) {
    return false;
  }

  const query = normalizeSearch(options.searchQuery);
  if (!query) {
    return true;
  }

  const haystack = [
    task.title,
    task.description ?? "",
    task.project_key,
    task.assignee_name ?? "",
    task.assignee_key ?? "",
  ]
    .join(" ")
    .toLowerCase();

  return haystack.includes(query);
};

const sortTasks = (tasks: TaskRecord[], mode: BoardSortMode): TaskRecord[] => {
  if (mode === "manual") {
    return [...tasks];
  }

  const byDueThenPriority = (a: TaskRecord, b: TaskRecord): number => {
    const aDue = parseIsoDate(a.due_date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const bDue = parseIsoDate(b.due_date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    if (aDue !== bDue) {
      return aDue - bDue;
    }
    return (PRIORITY_WEIGHT[b.priority] ?? 0) - (PRIORITY_WEIGHT[a.priority] ?? 0);
  };

  const byPriorityThenDue = (a: TaskRecord, b: TaskRecord): number => {
    const byPriority = (PRIORITY_WEIGHT[b.priority] ?? 0) - (PRIORITY_WEIGHT[a.priority] ?? 0);
    if (byPriority !== 0) {
      return byPriority;
    }
    const aDue = parseIsoDate(a.due_date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const bDue = parseIsoDate(b.due_date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    return aDue - bDue;
  };

  const byNewest = (a: TaskRecord, b: TaskRecord): number =>
    new Date(b.created_at).getTime() - new Date(a.created_at).getTime();

  if (mode === "due_date") {
    return [...tasks].sort(byDueThenPriority);
  }

  if (mode === "priority") {
    return [...tasks].sort(byPriorityThenDue);
  }

  if (mode === "newest") {
    return [...tasks].sort(byNewest);
  }

  return [...tasks].sort((a, b) => byNewest(b, a));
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

const hasActiveFilters = (options: KanbanOptions): boolean =>
  Boolean(normalizeSearch(options.searchQuery)) ||
  options.projectFilter !== "all" ||
  options.assigneeFilter !== "all" ||
  options.dueFilter !== "all" ||
  options.blockedOnly;

export const renderKanban = (container: HTMLElement, options: KanbanOptions): void => {
  const panel = document.createElement("section");
  panel.className = "panel";

  const filteredTasks = options.tasks.filter((task) => matchesFilters(task, options));
  const projects = [...new Set(options.tasks.map((task) => task.project_key))].sort((a, b) =>
    a.localeCompare(b),
  );
  const assignees = [...new Set(options.tasks.map((task) => getAssigneeValue(task)))].sort((a, b) =>
    getAssigneeLabel(a).localeCompare(getAssigneeLabel(b)),
  );
  const filtered = filteredTasks.length;
  const total = options.tasks.length;

  panel.innerHTML = `
    <div class="panel-header">
      <span>Tasks</span>
      <span class="right">${filtered} shown${filtered !== total ? ` of ${total}` : ""}</span>
    </div>
    <div class="kanban-toolbar">
      <div class="kanban-presets">
        ${PRESETS.map(
          (preset) => `
            <button
              type="button"
              class="button secondary tiny preset-button${options.activePreset === preset.id ? " active" : ""}"
              data-preset="${preset.id}"
            >
              ${preset.label}
            </button>
          `,
        ).join("")}
      </div>
      <div class="kanban-controls">
        <input
          class="text-input board-search"
          id="board-search"
          type="search"
          placeholder="Search tasks"
          value="${escapeHtml(options.searchQuery)}"
        />
        <select class="select-input board-filter" id="board-project-filter">
          <option value="all" ${options.projectFilter === "all" ? "selected" : ""}>All Projects</option>
          ${projects
            .map(
              (project) =>
                `<option value="${escapeHtml(project)}" ${options.projectFilter === project ? "selected" : ""}>${escapeHtml(project)}</option>`,
            )
            .join("")}
        </select>
        <select class="select-input board-filter" id="board-assignee-filter">
          <option value="all" ${options.assigneeFilter === "all" ? "selected" : ""}>All Assignees</option>
          ${assignees
            .map(
              (assignee) =>
                `<option value="${escapeHtml(assignee)}" ${options.assigneeFilter === assignee ? "selected" : ""}>${escapeHtml(getAssigneeLabel(assignee))}</option>`,
            )
            .join("")}
        </select>
        <select class="select-input board-filter" id="board-due-filter">
          <option value="all" ${options.dueFilter === "all" ? "selected" : ""}>All Due Dates</option>
          <option value="overdue" ${options.dueFilter === "overdue" ? "selected" : ""}>Overdue</option>
          <option value="today" ${options.dueFilter === "today" ? "selected" : ""}>Due Today</option>
          <option value="this_week" ${options.dueFilter === "this_week" ? "selected" : ""}>Due This Week</option>
        </select>
        <button
          type="button"
          class="button secondary tiny board-blocked-toggle${options.blockedOnly ? " active" : ""}"
          id="board-blocked-toggle"
          aria-pressed="${options.blockedOnly ? "true" : "false"}"
        >
          Blocked Only
        </button>
        <select class="select-input board-sort" id="board-sort">
          <option value="manual" ${options.sortMode === "manual" ? "selected" : ""}>Manual</option>
          <option value="due_date" ${options.sortMode === "due_date" ? "selected" : ""}>Due Date</option>
          <option value="priority" ${options.sortMode === "priority" ? "selected" : ""}>Priority</option>
          <option value="newest" ${options.sortMode === "newest" ? "selected" : ""}>Newest</option>
          <option value="oldest" ${options.sortMode === "oldest" ? "selected" : ""}>Oldest</option>
        </select>
      </div>
    </div>
    <div class="kanban"></div>
  `;

  const searchInput = panel.querySelector<HTMLInputElement>("#board-search");
  searchInput?.addEventListener("input", () => {
    options.onSearchChange(searchInput.value);
  });

  const projectFilter = panel.querySelector<HTMLSelectElement>("#board-project-filter");
  projectFilter?.addEventListener("change", () => {
    options.onProjectFilterChange(projectFilter.value);
  });

  const assigneeFilter = panel.querySelector<HTMLSelectElement>("#board-assignee-filter");
  assigneeFilter?.addEventListener("change", () => {
    options.onAssigneeFilterChange(assigneeFilter.value);
  });

  const dueFilter = panel.querySelector<HTMLSelectElement>("#board-due-filter");
  dueFilter?.addEventListener("change", () => {
    options.onDueFilterChange(dueFilter.value as BoardDueFilter);
  });

  const blockedToggle = panel.querySelector<HTMLButtonElement>("#board-blocked-toggle");
  blockedToggle?.addEventListener("click", () => {
    options.onBlockedOnlyChange(!options.blockedOnly);
  });

  const sortSelect = panel.querySelector<HTMLSelectElement>("#board-sort");
  sortSelect?.addEventListener("change", () => {
    options.onSortModeChange(sortSelect.value as BoardSortMode);
  });

  for (const presetButton of panel.querySelectorAll<HTMLButtonElement>(".preset-button")) {
    presetButton.addEventListener("click", () => {
      const preset = presetButton.dataset.preset;
      if (preset === "all" || preset === "overdue" || preset === "blocked" || preset === "this_week") {
        options.onApplyPreset(preset);
      }
    });
  }

  const grid = panel.querySelector<HTMLDivElement>(".kanban");
  if (!grid) {
    container.replaceChildren(panel);
    return;
  }

  const activeFilters = hasActiveFilters(options);
  let renderedColumns = 0;

  for (const column of COLUMNS) {
    const tasks = sortTasks(
      filteredTasks.filter((task) => task.status === column.status),
      options.sortMode,
    );

    if (activeFilters && tasks.length === 0) {
      continue;
    }

    renderedColumns += 1;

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

    for (const task of tasks) {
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
      const assignee = getAssigneeValue(task);

      card.innerHTML = `
        <div class="card-top">
          <div class="card-title">${escapeHtml(task.title)}</div>
          <button type="button" class="card-pin${task.is_pinned ? " active" : ""}">
            ${task.is_pinned ? "Pinned" : "Pin"}
          </button>
        </div>
        <div class="card-tags">${tags}</div>
        <div class="card-subtle">${escapeHtml(task.project_key)}${
          assignee !== UNASSIGNED_FILTER ? ` - ${escapeHtml(assignee)}` : ""
        }${task.tmux_window ? ` - ${escapeHtml(task.tmux_window)}` : ""}</div>
      `;

      const pinButton = card.querySelector<HTMLButtonElement>(".card-pin");
      pinButton?.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        pinButton.disabled = true;
        try {
          await options.onTogglePin(task.id, !task.is_pinned);
        } finally {
          pinButton.disabled = false;
        }
      });
      pinButton?.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
      });

      body.append(card);
    }

    grid.append(col);
  }

  if (renderedColumns === 0) {
    const emptyBoard = document.createElement("div");
    emptyBoard.className = "kanban-empty-board";
    emptyBoard.textContent = "No tasks match the current filters.";
    grid.append(emptyBoard);
  }

  container.replaceChildren(panel);
};
