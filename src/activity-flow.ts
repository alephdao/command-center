import type { TmuxActivityRecord } from "./types";

type ActivityFlowOptions = {
  activities: TmuxActivityRecord[];
  limit: number;
  onLimitChange: (limit: number) => void;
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
  const panel = document.createElement("section");
  panel.className = "panel";

  panel.innerHTML = `
    <div class="panel-header">
      <span>Tmux Activity</span>
      <div class="activity-controls">
        <span class="right">last active panes</span>
        <select class="select-input activity-select" id="activity-limit">
          ${[5, 10, 20, 40]
            .map((count) => `<option value="${count}" ${count === options.limit ? "selected" : ""}>${count}</option>`)
            .join("")}
        </select>
      </div>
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

  const list = panel.querySelector<HTMLDivElement>(".activity-list");
  if (!list) {
    container.replaceChildren(panel);
    return;
  }

  if (options.activities.length === 0) {
    const empty = document.createElement("div");
    empty.className = "card-empty";
    empty.textContent = "No tmux activity yet.";
    list.append(empty);
    container.replaceChildren(panel);
    return;
  }

  for (const activity of options.activities) {
    const row = document.createElement("div");
    row.className = "activity-item";

    row.innerHTML = `
      <button class="activity-head" type="button">
        <span class="activity-target">${escapeHtml(activity.target)}</span>
        <span class="activity-command">${escapeHtml(activity.current_command ?? "unknown")}</span>
        <span class="activity-time">${formatRelative(activity.activity_epoch)}</span>
      </button>
      <div class="activity-preview">${escapeHtml(activity.preview || "(no output)")}</div>
      <pre class="activity-output hidden">${escapeHtml(activity.output || "(no captured output)")}</pre>
    `;

    const head = row.querySelector<HTMLButtonElement>(".activity-head");
    const output = row.querySelector<HTMLPreElement>(".activity-output");
    head?.addEventListener("click", () => {
      output?.classList.toggle("hidden");
    });

    list.append(row);
  }

  container.replaceChildren(panel);
};
