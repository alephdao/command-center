import type { TaskRecord } from "./types";

const DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  weekday: "short",
});

const DATE_SHORT = new Intl.DateTimeFormat("en-US", {
  month: "numeric",
  day: "numeric",
});

const DAY_MS = 1000 * 60 * 60 * 24;

export const parseIsoDate = (value: string | null | undefined): Date | null => {
  if (!value) {
    return null;
  }

  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed;
};

export const isDueToday = (date: Date): boolean => {
  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
};

export const isOverdue = (date: Date): boolean => {
  const now = new Date();
  const nowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return date.getTime() < nowDate.getTime();
};

export const formatFocusDue = (value: string | null): string => {
  const date = parseIsoDate(value);
  if (!date) {
    return "";
  }
  if (isDueToday(date)) {
    return "today";
  }

  const diffDays = Math.floor((date.getTime() - Date.now()) / DAY_MS);
  if (diffDays >= 0 && diffDays < 6) {
    return DATE_FORMAT.format(date).split(" ")[0] ?? DATE_SHORT.format(date);
  }

  return DATE_SHORT.format(date);
};

export const getStartOfWeek = (source = new Date()): Date => {
  const day = source.getDay();
  const diff = source.getDate() - day;
  return new Date(source.getFullYear(), source.getMonth(), diff);
};

export const getEndOfWeek = (source = new Date()): Date => {
  const start = getStartOfWeek(source);
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
};

export const inThisWeek = (value: string | null): boolean => {
  const date = parseIsoDate(value);
  if (!date) {
    return false;
  }

  const start = getStartOfWeek();
  const end = getEndOfWeek();

  return date.getTime() >= start.getTime() && date.getTime() <= end.getTime();
};

export const formatWeekRange = (): string => {
  const start = getStartOfWeek();
  const end = getEndOfWeek();
  return `${DATE_FORMAT.format(start)} - ${DATE_FORMAT.format(end)}`;
};

export const sortFocusTasks = (tasks: TaskRecord[]): TaskRecord[] =>
  [...tasks].sort((a, b) => {
    const aDate = parseIsoDate(a.due_date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const bDate = parseIsoDate(b.due_date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    if (aDate !== bDate) {
      return aDate - bDate;
    }

    const priorityWeight: Record<string, number> = {
      high: 3,
      medium: 2,
      low: 1,
    };
    return (priorityWeight[b.priority] ?? 0) - (priorityWeight[a.priority] ?? 0);
  });

export const dueTag = (value: string | null): { label: string; kind: "today" | "overdue" | "soon" } | null => {
  const date = parseIsoDate(value);
  if (!date) {
    return null;
  }

  if (isOverdue(date)) {
    return { label: `overdue ${DATE_SHORT.format(date)}`, kind: "overdue" };
  }

  if (isDueToday(date)) {
    return { label: "due today", kind: "today" };
  }

  const days = Math.round((date.getTime() - Date.now()) / DAY_MS);
  if (days <= 4) {
    return { label: `due ${DATE_SHORT.format(date)}`, kind: "soon" };
  }

  return null;
};
