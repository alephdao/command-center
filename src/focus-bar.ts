import { formatFocusDue, formatWeekRange, inThisWeek, parseIsoDate, sortFocusTasks } from "./date-utils";
import type { TaskRecord } from "./types";

type FocusBarOptions = {
  tasks: TaskRecord[];
  onOpenTask: (taskId: number) => void;
};

const STATUS_DOT_CLASS: Record<TaskRecord["status"], string> = {
  backlog: "dot-backlog",
  todo: "dot-todo",
  in_progress: "dot-in_progress",
  review: "dot-review",
  blocked: "dot-blocked",
  done: "dot-done",
};

const formatColumnLabel = (date: Date): string => {
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const fmt = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "numeric",
    day: "numeric",
  });

  return isToday ? `Today - ${fmt.format(date)}` : fmt.format(date);
};

const collectColumns = (tasks: TaskRecord[]): Array<{ label: string; key: string; items: TaskRecord[]; today: boolean }> => {
  const map = new Map<string, TaskRecord[]>();

  for (const task of tasks) {
    const date = parseIsoDate(task.due_date);
    if (!date || !inThisWeek(task.due_date)) {
      continue;
    }

    const key = task.due_date as string;
    if (!map.has(key)) {
      map.set(key, []);
    }
    map.get(key)?.push(task);
  }

  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  if (!map.has(todayKey)) {
    map.set(todayKey, []);
  }

  const keys = [...map.keys()].sort();

  return keys.slice(0, 4).map((key) => {
    const date = parseIsoDate(key)!;
    return {
      key,
      label: formatColumnLabel(date),
      items: sortFocusTasks(map.get(key) ?? []),
      today: key === todayKey,
    };
  });
};

export const renderFocusBar = (container: HTMLElement, options: FocusBarOptions): void => {
  const activeTasks = options.tasks.filter((task) => task.status !== "done");
  const dueThisWeek = activeTasks.filter((task) => inThisWeek(task.due_date));
  const columns = collectColumns(dueThisWeek);

  const panel = document.createElement("section");
  panel.className = "panel";

  panel.innerHTML = `
    <div class="panel-header focus-header">
      <span>${formatWeekRange()}</span>
      <span class="right">${dueThisWeek.length} due this week</span>
    </div>
    <div class="focus-grid"></div>
  `;

  const grid = panel.querySelector<HTMLDivElement>(".focus-grid");
  if (!grid) {
    container.replaceChildren(panel);
    return;
  }

  for (const column of columns) {
    const col = document.createElement("div");
    col.className = "focus-col";

    const label = document.createElement("div");
    label.className = `focus-col-label${column.today ? " today" : ""}`;
    label.textContent = column.label;
    col.append(label);

    if (column.items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "focus-empty";
      empty.textContent = "No due tasks";
      col.append(empty);
    } else {
      for (const task of column.items) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "focus-item";
        button.addEventListener("click", () => options.onOpenTask(task.id));

        button.innerHTML = `
          <span class="focus-dot ${STATUS_DOT_CLASS[task.status]}"></span>
          <span class="focus-title">${task.title}</span>
          <span class="focus-due">${formatFocusDue(task.due_date)}</span>
        `;

        col.append(button);
      }
    }

    grid.append(col);
  }

  container.replaceChildren(panel);
};
