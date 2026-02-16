import type { TaskRecord } from "./types";

const splitTarget = (target: string): { session: string; window: string | null } => {
  const idx = target.indexOf(":");
  if (idx < 0) {
    return { session: target, window: null };
  }

  return {
    session: target.slice(0, idx),
    window: target.slice(idx + 1) || null,
  };
};

export const resolveTaskTarget = (task: TaskRecord | null): string | null => {
  if (!task) {
    return null;
  }

  const session = task.tmux_session?.trim() || null;
  const window = task.tmux_window?.trim() || null;

  if (window && window.includes(":")) {
    return window;
  }

  if (window && session) {
    return `${session}:${window}`;
  }

  if (window) {
    return window;
  }

  if (session) {
    return session;
  }

  return null;
};

export const sessionFromTarget = (target: string | null | undefined): string | null => {
  if (!target) {
    return null;
  }

  const trimmed = target.trim();
  if (!trimmed) {
    return null;
  }

  if (!trimmed.includes(":")) {
    return trimmed;
  }

  const parsed = splitTarget(trimmed);
  return parsed.session || null;
};
