import "./style.css";
import { api } from "./api";
import { renderActivityFlow } from "./activity-flow";
import { renderCommandBar } from "./command-bar";
import { renderDevChat } from "./dev-chat";
import { renderCreateTask, type TaskDraft } from "./create-task";
import { renderPinnedBar } from "./focus-bar";
import {
  renderKanban,
  type BoardDueFilter,
  type BoardPreset,
  type BoardSortMode,
} from "./kanban";
import { renderTaskDetail } from "./task-detail";
import { resolveTaskTarget } from "./tmux-target";
import type {
  TaskPatchInput,
  TaskRecord,
  TaskStatus,
  TmuxActivityRecord,
  TmuxSessionRecord,
} from "./types";

type ThemeMode = "dark" | "light";

const THEME_STORAGE_KEY = "command-center-theme";

const getInitialTheme = (): ThemeMode => {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "dark" || stored === "light") {
      return stored;
    }
  } catch {
    // localStorage can be blocked in strict browser modes
  }

  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
};

const app = document.querySelector<HTMLDivElement>("#app");
const modalRoot = document.querySelector<HTMLDivElement>("#modal-root");
const toastRoot = document.querySelector<HTMLDivElement>("#toast-root");

if (!app || !modalRoot || !toastRoot) {
  throw new Error("Missing app mount nodes");
}

app.innerHTML = `
  <main class="dashboard">
    <div class="dashboard-topbar">
      <button id="theme-toggle" class="button secondary tiny theme-toggle" type="button"></button>
    </div>
    <div id="create-root"></div>
    <div id="focus-root"></div>
    <div id="activity-root"></div>
    <div id="dev-chat-root"></div>
    <div id="kanban-root"></div>
  </main>
`;

const createRoot = app.querySelector<HTMLDivElement>("#create-root");
const focusRoot = app.querySelector<HTMLDivElement>("#focus-root");
const activityRoot = app.querySelector<HTMLDivElement>("#activity-root");
const devChatRoot = app.querySelector<HTMLDivElement>("#dev-chat-root");
const kanbanRoot = app.querySelector<HTMLDivElement>("#kanban-root");
const themeToggleButton = app.querySelector<HTMLButtonElement>("#theme-toggle");

if (!createRoot || !focusRoot || !activityRoot || !devChatRoot || !kanbanRoot || !themeToggleButton) {
  throw new Error("Unable to initialize app layout");
}

type AppState = {
  tasks: TaskRecord[];
  selectedTaskId: number | null;
  modalTaskId: number | null;
  tmuxSessions: TmuxSessionRecord[];
  tmuxActivity: TmuxActivityRecord[];
  activityLimit: number;
  activityProjectFilter: string;
  activityChannelSearch: string;
  activityExpandedTarget: string | null;
  activityCommandDrafts: Record<string, string>;
  activitySending: Record<string, boolean>;
  activityStopping: Record<string, boolean>;
  loading: boolean;
  creatingTask: boolean;
  createOpen: boolean;
  createDraft: TaskDraft;
  devChatOutput: string;
  devChatExpanded: boolean;
  devChatSending: boolean;
  devChatStopping: boolean;
  devChatTarget: string;
  boardSearch: string;
  boardProject: string;
  boardAssignee: string;
  boardDueFilter: BoardDueFilter;
  boardBlockedOnly: boolean;
  boardSort: BoardSortMode;
  boardPreset: BoardPreset;
  theme: ThemeMode;
};

const state: AppState = {
  tasks: [],
  selectedTaskId: null,
  modalTaskId: null,
  tmuxSessions: [],
  tmuxActivity: [],
  activityLimit: 5,
  activityProjectFilter: "all",
  activityChannelSearch: "",
  activityExpandedTarget: null,
  activityCommandDrafts: {},
  activitySending: {},
  activityStopping: {},
  loading: true,
  creatingTask: false,
  createOpen: false,
  createDraft: {
    title: "",
    project_key: "klemtek",
    status: "backlog",
    priority: "medium",
    due_date: "",
    description: "",
    tmux_session: "",
  },
  devChatOutput: "",
  devChatExpanded: false,
  devChatSending: false,
  devChatStopping: false,
  devChatTarget: "command-center:dev-chat",
  boardSearch: "",
  boardProject: "all",
  boardAssignee: "all",
  boardDueFilter: "all",
  boardBlockedOnly: false,
  boardSort: "manual",
  boardPreset: "all",
  theme: getInitialTheme(),
};

let devChatLoadSeq = 0;

const applyTheme = (theme: ThemeMode): void => {
  document.documentElement.dataset.theme = theme;
  const next = theme === "dark" ? "light" : "dark";
  themeToggleButton.textContent = `${next} mode`;
  themeToggleButton.setAttribute("aria-label", `Switch to ${next} mode`);
};

const persistTheme = (theme: ThemeMode): void => {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // no-op when storage is unavailable
  }
};

themeToggleButton.addEventListener("click", () => {
  state.theme = state.theme === "dark" ? "light" : "dark";
  applyTheme(state.theme);
  persistTheme(state.theme);
});

applyTheme(state.theme);

const PROJECT_SESSION_MAP: Record<string, string> = {
  klemtek: "default",
  corban: "corban",
  urbit: "urbit",
};

const applyBoardPreset = (preset: Exclude<BoardPreset, "custom">): void => {
  state.boardPreset = preset;

  if (preset === "all") {
    state.boardSearch = "";
    state.boardProject = "all";
    state.boardAssignee = "all";
    state.boardDueFilter = "all";
    state.boardBlockedOnly = false;
    return;
  }

  if (preset === "overdue") {
    state.boardSearch = "";
    state.boardProject = "all";
    state.boardAssignee = "all";
    state.boardDueFilter = "overdue";
    state.boardBlockedOnly = false;
    return;
  }

  if (preset === "blocked") {
    state.boardSearch = "";
    state.boardProject = "all";
    state.boardAssignee = "all";
    state.boardDueFilter = "all";
    state.boardBlockedOnly = true;
    return;
  }

  state.boardSearch = "";
  state.boardProject = "all";
  state.boardAssignee = "all";
  state.boardDueFilter = "this_week";
  state.boardBlockedOnly = false;
};

const markBoardPresetCustom = (): void => {
  if (state.boardPreset !== "custom") {
    state.boardPreset = "custom";
  }
};

const getTaskById = (taskId: number | null): TaskRecord | null => {
  if (!taskId) {
    return null;
  }
  return state.tasks.find((task) => task.id === taskId) ?? null;
};

const mergeTask = (next: TaskRecord): void => {
  const index = state.tasks.findIndex((task) => task.id === next.id);
  if (index < 0) {
    state.tasks = [next, ...state.tasks];
    return;
  }

  const copy = [...state.tasks];
  copy[index] = next;
  state.tasks = copy;
};

const toast = (message: string, kind?: "error"): void => {
  const node = document.createElement("div");
  node.className = `toast${kind ? ` ${kind}` : ""}`;
  node.textContent = message;
  toastRoot.append(node);

  window.setTimeout(() => {
    node.remove();
  }, 3400);
};

const renderActivityPanel = (): void => {
  const channelProjectMap: Record<string, string> = {};
  const sessionProjectMap: Record<string, string> = {};

  for (const [project, session] of Object.entries(PROJECT_SESSION_MAP)) {
    sessionProjectMap[session] = project;
  }

  for (const task of state.tasks) {
    const windowTarget = task.tmux_window?.trim();
    if (windowTarget && !channelProjectMap[windowTarget]) {
      channelProjectMap[windowTarget] = task.project_key;
    }

    const session = task.tmux_session?.trim();
    if (!session || sessionProjectMap[session]) {
      continue;
    }
    sessionProjectMap[session] = task.project_key;
  }

  renderActivityFlow(activityRoot, {
    activities: state.tmuxActivity,
    limit: state.activityLimit,
    projectFilter: state.activityProjectFilter,
    channelSearch: state.activityChannelSearch,
    expandedTarget: state.activityExpandedTarget,
    commandDraftByTarget: state.activityCommandDrafts,
    sendingByTarget: state.activitySending,
    stoppingByTarget: state.activityStopping,
    channelProjectMap,
    sessionProjectMap,
    onLimitChange: (limit) => {
      state.activityLimit = limit;
      renderActivityPanel();
      void loadTmuxActivity();
    },
    onProjectFilterChange: (project) => {
      state.activityProjectFilter = project;
      renderActivityPanel();
    },
    onChannelSearchChange: (query) => {
      state.activityChannelSearch = query;
      renderActivityPanel();
    },
    onToggleExpanded: (target) => {
      state.activityExpandedTarget = state.activityExpandedTarget === target ? null : target;
      renderActivityPanel();
    },
    onCommandDraftChange: (target, value) => {
      state.activityCommandDrafts[target] = value;
    },
    onSendToTarget: async (target, message) => {
      await sendActivityCommand(target, message);
    },
    onStopTarget: async (target) => {
      await stopActivityTarget(target);
    },
    onOpenTarget: async (target) => {
      try {
        const result = await api.openTmuxTarget(target);
        toast(`Opened ${result.target} in ${result.app}`);
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), "error");
      }
    },
  });
};

const sendTaskCommand = async (
  task: TaskRecord,
  command: string,
  targetOverride?: string,
): Promise<{ target: string }> => {
  const response = await api.sendTmuxCommand({
    task_id: task.id,
    target: targetOverride ?? resolveTaskTarget(task) ?? undefined,
    keys: command,
  });

  if (response.task) {
    mergeTask(response.task);
    render();
  } else {
    void loadTasks();
  }

  return { target: response.target };
};

const sendActivityCommand = async (target: string, message: string): Promise<void> => {
  if (state.activitySending[target] || state.activityStopping[target]) {
    return;
  }

  const trimmed = message.trim();
  if (!trimmed) {
    return;
  }

  state.activitySending[target] = true;
  renderActivityPanel();

  try {
    const result = await api.sendTmuxCommand({ target, keys: trimmed });
    state.activityCommandDrafts[target] = "";
    toast(`Sent to ${result.target}`);
    setTimeout(() => void loadTmuxActivity(), 250);
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error");
  } finally {
    state.activitySending[target] = false;
    renderActivityPanel();
  }
};

const stopActivityTarget = async (target: string): Promise<void> => {
  if (state.activityStopping[target]) {
    return;
  }

  state.activityStopping[target] = true;
  renderActivityPanel();

  try {
    const result = await api.stopTmuxTarget(target);
    toast(`Stopped ${result.target}`);
    setTimeout(() => void loadTmuxActivity(), 250);
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error");
  } finally {
    state.activityStopping[target] = false;
    renderActivityPanel();
  }
};

const render = (): void => {
  renderCreateTask(createRoot, {
    open: state.createOpen,
    creating: state.creatingTask,
    draft: state.createDraft,
    onToggle: () => {
      state.createOpen = !state.createOpen;
      render();
    },
    onChange: (patch) => {
      state.createDraft = {
        ...state.createDraft,
        ...patch,
      };
    },
    onCreate: async () => {
      if (!state.createDraft.title.trim()) {
        toast("Title is required.", "error");
        return;
      }

      state.creatingTask = true;
      render();

      try {
        const projectSession = PROJECT_SESSION_MAP[state.createDraft.project_key] ?? "";
        const created = await api.createTask({
          title: state.createDraft.title.trim(),
          project_key: state.createDraft.project_key,
          status: state.createDraft.status,
          priority: state.createDraft.priority,
          due_date: state.createDraft.due_date || null,
          description: state.createDraft.description.trim() || null,
          tmux_session: state.createDraft.tmux_session.trim() || projectSession || null,
        });

        mergeTask(created);
        state.selectedTaskId = created.id;
        state.createOpen = false;
        state.createDraft = {
          title: "",
          project_key: state.createDraft.project_key,
          status: "backlog",
          priority: "medium",
          due_date: "",
          description: "",
          tmux_session: "",
        };
        toast("Task created.");
        render();
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), "error");
      } finally {
        state.creatingTask = false;
        render();
      }
    },
  });

  renderPinnedBar(focusRoot, {
    tasks: state.tasks,
    onOpenTask: (taskId) => {
      state.selectedTaskId = taskId;
      state.modalTaskId = taskId;
      render();
    },
    onTogglePin: async (taskId, pinned) => {
      await toggleTaskPin(taskId, pinned);
    },
  });

  renderActivityPanel();

  renderDevChatPanel();

  renderKanban(kanbanRoot, {
    tasks: state.tasks,
    selectedTaskId: state.selectedTaskId,
    searchQuery: state.boardSearch,
    projectFilter: state.boardProject,
    assigneeFilter: state.boardAssignee,
    dueFilter: state.boardDueFilter,
    blockedOnly: state.boardBlockedOnly,
    sortMode: state.boardSort,
    activePreset: state.boardPreset,
    onSearchChange: (value) => {
      state.boardSearch = value;
      markBoardPresetCustom();
      render();
    },
    onProjectFilterChange: (value) => {
      state.boardProject = value;
      markBoardPresetCustom();
      render();
    },
    onAssigneeFilterChange: (value) => {
      state.boardAssignee = value;
      markBoardPresetCustom();
      render();
    },
    onDueFilterChange: (value) => {
      state.boardDueFilter = value;
      markBoardPresetCustom();
      render();
    },
    onBlockedOnlyChange: (blocked) => {
      state.boardBlockedOnly = blocked;
      markBoardPresetCustom();
      render();
    },
    onSortModeChange: (value) => {
      state.boardSort = value;
      markBoardPresetCustom();
      render();
    },
    onApplyPreset: (preset) => {
      applyBoardPreset(preset);
      render();
    },
    onSelectTask: (taskId) => {
      state.selectedTaskId = taskId;
      render();
    },
    onOpenTask: (taskId) => {
      state.modalTaskId = taskId;
      render();
    },
    onMoveTask: async (taskId, status) => {
      await moveTaskStatus(taskId, status);
    },
    onTogglePin: async (taskId, pinned) => {
      await toggleTaskPin(taskId, pinned);
    },
  });

  const kanbanPanel = kanbanRoot.querySelector<HTMLElement>(".panel");
  if (kanbanPanel) {
    const commandHost = document.createElement("div");
    kanbanPanel.append(commandHost);
    renderCommandBar(commandHost, {
      selectedTask: getTaskById(state.selectedTaskId),
      onSend: async (task, command) => {
        return sendTaskCommand(task, command);
      },
      onToast: toast,
    });
  }

  renderTaskDetail(modalRoot, {
    task: getTaskById(state.modalTaskId),
    visible: state.modalTaskId !== null,
    tmuxSessions: state.tmuxSessions,
    onClose: () => {
      state.modalTaskId = null;
      render();
    },
    onPatch: async (taskId, patch) => {
      await patchTask(taskId, patch);
    },
    onSendTmux: async (task, command, targetOverride) => {
      return sendTaskCommand(task, command, targetOverride);
    },
    onCreateTmuxWindow: async (session, name, projectKey) => {
      const created = await api.createTmuxWindow({
        session,
        name,
        project_key: projectKey,
      });
      await loadTmuxSessions();
      render();
      return created;
    },
    onArchive: async (taskId, archived) => {
      try {
        const updated = await api.archiveTask(taskId, archived);
        mergeTask(updated);
        if (archived) {
          if (state.selectedTaskId === taskId) {
            state.selectedTaskId = null;
          }
          state.modalTaskId = null;
        }
        toast(archived ? "Task archived." : "Task restored.");
        render();
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), "error");
      }
    },
    onDelete: async (taskId) => {
      try {
        await api.deleteTask(taskId);
        state.tasks = state.tasks.filter((task) => task.id !== taskId);
        if (state.selectedTaskId === taskId) {
          state.selectedTaskId = null;
        }
        if (state.modalTaskId === taskId) {
          state.modalTaskId = null;
        }
        toast("Task deleted.");
        render();
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), "error");
      }
    },
    onLoadMeetings: async (task) => {
      const today = new Date();
      const fromDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 28)
        .toISOString()
        .slice(0, 10);
      const toDate = today.toISOString().slice(0, 10);

      return api.listMeetings({
        project_key: task.project_key,
        from: fromDate,
        to: toDate,
      });
    },
    onLoadMessages: async (_task) => {
      const today = new Date();
      const fromDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 14)
        .toISOString()
        .slice(0, 10);
      return api.listMessages({ from: fromDate, limit: 50 });
    },
    onToast: toast,
  });
};

const moveTaskStatus = async (taskId: number, status: TaskStatus): Promise<void> => {
  const existing = getTaskById(taskId);
  if (!existing || existing.status === status) {
    return;
  }

  const snapshot = [...state.tasks];
  state.tasks = state.tasks.map((task) => (task.id === taskId ? { ...task, status } : task));
  render();

  try {
    const patched = await api.patchTask(taskId, { status });

    if (status === "todo" && !patched.tmux_session) {
      const mapped = PROJECT_SESSION_MAP[patched.project_key];
      if (mapped) {
        const withSession = await api.patchTask(taskId, { tmux_session: mapped });
        mergeTask(withSession);
      } else {
        mergeTask(patched);
      }
    } else {
      mergeTask(patched);
    }

    render();
  } catch (error) {
    state.tasks = snapshot;
    render();
    toast(error instanceof Error ? error.message : String(error), "error");
  }
};

const toggleTaskPin = async (taskId: number, pinned: boolean): Promise<void> => {
  const existing = getTaskById(taskId);
  if (!existing || existing.is_pinned === pinned) {
    return;
  }

  const snapshot = [...state.tasks];
  state.tasks = state.tasks.map((task) => (task.id === taskId ? { ...task, is_pinned: pinned } : task));
  render();

  try {
    const patched = await api.patchTask(taskId, { is_pinned: pinned });
    mergeTask(patched);
    render();
  } catch (error) {
    state.tasks = snapshot;
    render();
    toast(error instanceof Error ? error.message : String(error), "error");
  }
};

const patchTask = async (taskId: number, patch: TaskPatchInput): Promise<void> => {
  const patched = await api.patchTask(taskId, patch);
  mergeTask(patched);
  render();
};

const loadTasks = async (): Promise<void> => {
  try {
    const tasks = await api.listTasks();
    state.tasks = tasks;
    state.loading = false;

    if (state.selectedTaskId && !tasks.find((task) => task.id === state.selectedTaskId)) {
      state.selectedTaskId = null;
    }
    if (state.modalTaskId && !tasks.find((task) => task.id === state.modalTaskId)) {
      state.modalTaskId = null;
    }

    render();
  } catch (error) {
    state.loading = false;
    toast(error instanceof Error ? error.message : String(error), "error");
  }
};

const loadTmuxSessions = async (): Promise<void> => {
  try {
    state.tmuxSessions = await api.listTmuxSessions();
  } catch {
    state.tmuxSessions = [];
  }
};

const loadTmuxActivity = async (): Promise<void> => {
  try {
    state.tmuxActivity = await api.listTmuxActivity(state.activityLimit, 30);
    if (
      state.activityExpandedTarget &&
      !state.tmuxActivity.some((activity) => activity.target === state.activityExpandedTarget)
    ) {
      state.activityExpandedTarget = null;
    }
    renderActivityPanel();
  } catch {
    state.tmuxActivity = [];
    state.activityExpandedTarget = null;
    renderActivityPanel();
  }
};

const renderDevChatPanel = (): void => {
  renderDevChat(devChatRoot, {
    output: state.devChatOutput,
    expanded: state.devChatExpanded,
    sending: state.devChatSending,
    stopping: state.devChatStopping,
    target: state.devChatTarget,
    onToggle: () => {
      state.devChatExpanded = !state.devChatExpanded;
      renderDevChatPanel();
      if (state.devChatExpanded) {
        void loadDevChatOutput();
      }
    },
    onSend: (message) => {
      void sendDevChat(message);
    },
    onStop: () => {
      void stopDevChat();
    },
    onOpen: () => {
      void openDevChat();
    },
  });
};

const loadDevChatOutput = async (): Promise<void> => {
  const loadSeq = ++devChatLoadSeq;
  try {
    const result = await api.getDevChatOutput(100);
    if (loadSeq !== devChatLoadSeq) {
      return;
    }

    if (result.output === state.devChatOutput && result.target === state.devChatTarget) {
      return;
    }

    state.devChatOutput = result.output;
    state.devChatTarget = result.target;
    renderDevChatPanel();
  } catch {
    // silently ignore poll errors
  }
};

const sendDevChat = async (message: string): Promise<void> => {
  if (state.devChatSending || state.devChatStopping) {
    return;
  }

  state.devChatSending = true;
  renderDevChatPanel();

  try {
    const result = await api.sendDevChat(message);
    state.devChatTarget = result.target;
    toast(`Sent to ${result.target}`);
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error");
  } finally {
    state.devChatSending = false;
    renderDevChatPanel();
    // Fetch output shortly after send
    setTimeout(() => void loadDevChatOutput(), 1500);
  }
};

const stopDevChat = async (): Promise<void> => {
  if (state.devChatStopping) {
    return;
  }

  state.devChatStopping = true;
  renderDevChatPanel();

  try {
    const result = await api.stopDevChat();
    state.devChatTarget = result.target;
    toast(`Stopped ${result.target}`);
    setTimeout(() => void loadDevChatOutput(), 250);
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error");
  } finally {
    state.devChatStopping = false;
    renderDevChatPanel();
  }
};

const openDevChat = async (): Promise<void> => {
  try {
    const result = await api.openDevChat();
    state.devChatTarget = result.target;
    toast(`Opened ${result.target} in ${result.app}`);
    renderDevChatPanel();
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error");
  }
};

render();
void loadTasks();
void loadTmuxSessions();
void loadTmuxActivity();

window.setInterval(() => {
  void loadTasks();
}, 15_000);

window.setInterval(() => {
  void loadTmuxSessions();
}, 10_000);

window.setInterval(() => {
  void loadTmuxActivity();
}, 3_000);

window.setInterval(() => {
  if (state.devChatExpanded) {
    void loadDevChatOutput();
  }
}, 2_000);
