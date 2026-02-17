import type { TmuxActivityRecord } from "./types";

type ActivityFlowOptions = {
  activities: TmuxActivityRecord[];
  limit: number;
  projectFilter: string;
  channelSearch: string;
  channelProjectMap: Record<string, string>;
  sessionProjectMap: Record<string, string>;
  onLimitChange: (limit: number) => void;
  onProjectFilterChange: (project: string) => void;
  onChannelSearchChange: (query: string) => void;
  onOpenTarget: (target: string) => void | Promise<void>;
};

const formatRelative = (epochSeconds: number): string => {
  const diff = Date.now() - epochSeconds * 1000;
  if (!Number.isFinite(diff) || diff < 0) {
    return "just now";
  }

  const secs = Math.floor(diff / 1000);
  if (secs < 60) {
    return `${secs}s ago`;
  }
  const mins = Math.floor(secs / 60);
  if (mins < 60) {
    return `${mins}m ago`;
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  return `${Math.floor(hours / 24)}d ago`;
};

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const renderActivityFlow = (container: HTMLElement, options: ActivityFlowOptions): void => {
  const resolveProject = (activity: TmuxActivityRecord): string => {
    const channelKey = activity.target.replace(/\.\d+$/, "");
    return (
      options.channelProjectMap[channelKey] ??
      options.sessionProjectMap[activity.session] ??
      "other"
    );
  };
  const projectOptions = [...new Set(options.activities.map((activity) => resolveProject(activity)))].sort(
    (a, b) => a.localeCompare(b),
  );
  const search = options.channelSearch.trim().toLowerCase();
  const filteredActivities = options.activities.filter((activity) => {
    const project = resolveProject(activity);
    if (options.projectFilter !== "all" && project !== options.projectFilter) {
      return false;
    }
    if (search && !`${activity.target} ${activity.session}`.toLowerCase().includes(search)) {
      return false;
    }
    return true;
  });

  const panel = document.createElement("section");
  panel.className = "panel";

  panel.innerHTML = `
    <div class="panel-header">
      <span>Tmux Activity</span>
      <div class="activity-controls">
        <span class="right">${filteredActivities.length} shown</span>
        <select class="select-input activity-select" id="activity-limit">
          ${[5, 10, 20, 40]
            .map((count) => `<option value="${count}" ${count === options.limit ? "selected" : ""}>${count}</option>`)
            .join("")}
        </select>
      </div>
    </div>
    <div class="activity-toolbar">
      <select class="select-input activity-project-filter" id="activity-project-filter">
        <option value="all" ${options.projectFilter === "all" ? "selected" : ""}>All Projects</option>
        ${projectOptions
          .map(
            (project) =>
              `<option value="${escapeHtml(project)}" ${options.projectFilter === project ? "selected" : ""}>${escapeHtml(project)}</option>`,
          )
          .join("")}
      </select>
      <input
        class="text-input activity-search"
        id="activity-channel-search"
        type="search"
        placeholder="Search tmux channel"
        value="${escapeHtml(options.channelSearch)}"
      />
    </div>
    <div class="activity-list"></div>
  `;

  const select = panel.querySelector<HTMLSelectElement>("#activity-limit");
  select?.addEventListener("change", () => {
    const next = Number(select.value);
    if (Number.isInteger(next) && next > 0) {
      options.onLimitChange(next);
    }
  });

  const projectSelect = panel.querySelector<HTMLSelectElement>("#activity-project-filter");
  projectSelect?.addEventListener("change", () => {
    options.onProjectFilterChange(projectSelect.value);
  });

  const channelSearchInput = panel.querySelector<HTMLInputElement>("#activity-channel-search");
  channelSearchInput?.addEventListener("input", () => {
    options.onChannelSearchChange(channelSearchInput.value);
  });

  const list = panel.querySelector<HTMLDivElement>(".activity-list");
  if (!list) {
    container.replaceChildren(panel);
    return;
  }

  if (filteredActivities.length === 0) {
    const empty = document.createElement("div");
    empty.className = "card-empty";
    empty.textContent =
      options.activities.length === 0
        ? "No tmux activity yet."
        : "No tmux activity matches current filters.";
    list.append(empty);
    container.replaceChildren(panel);
    return;
  }

  for (const activity of filteredActivities) {
    const row = document.createElement("div");
    row.className = "activity-item";

    row.innerHTML = `
      <div class="activity-top">
        <button class="activity-head" type="button">
          <span class="activity-target">${escapeHtml(activity.target)}</span>
          <span class="activity-command">${escapeHtml(activity.current_command ?? "unknown")}</span>
          <span class="activity-time">${formatRelative(activity.activity_epoch)}</span>
        </button>
        <button
          class="activity-open"
          type="button"
          title="Open in Ghostty"
          aria-label="Open ${escapeHtml(activity.target)} in Ghostty"
        >
          &#8599;
        </button>
      </div>
      <div class="activity-preview">${escapeHtml(activity.preview || "(no output)")}</div>
      <pre class="activity-output hidden">${escapeHtml(activity.output || "(no captured output)")}</pre>
    `;

    const head = row.querySelector<HTMLButtonElement>(".activity-head");
    const output = row.querySelector<HTMLPreElement>(".activity-output");
    const openButton = row.querySelector<HTMLButtonElement>(".activity-open");
    head?.addEventListener("click", () => {
      output?.classList.toggle("hidden");
    });
    openButton?.addEventListener("click", () => {
      void options.onOpenTarget(activity.target);
    });

    list.append(row);
  }

  container.replaceChildren(panel);
};
