import { spawn } from "node:child_process";
import express from "express";
import cors from "cors";
import {
  TASK_STATUSES,
  type HealthResponse,
  type TaskCreateInput,
  type TaskPatchInput,
  type TmuxActivityRecord,
  type TaskRecord,
  type TmuxSessionRecord,
} from "../shared/types";
import { config } from "./config";
import { createDataStore } from "./db";

const STATUS_SET = new Set<string>(TASK_STATUSES);
const PRIORITY_SET = new Set(["high", "medium", "low"]);
const MAX_WINDOW_NAME = 40;
const DEFAULT_TERMINAL_APPS = ["Ghostty", "Ghosty"] as const;

type ProcessResult = {
  stdout: string;
  stderr: string;
  code: number | null;
};

type TmuxClientRecord = {
  tty: string;
  session: string;
  termName: string;
  activityEpoch: number;
};

const truncateWindowName = (title: string): string => {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_WINDOW_NAME);

  return cleaned || "task";
};

const runTmuxWithBun = async (
  args: string[],
): Promise<{ stdout: string; stderr: string; code: number | null } | null> => {
  const bun = (globalThis as { Bun?: { spawn: (cmd: string[], options: unknown) => any } }).Bun;
  if (!bun?.spawn) {
    return null;
  }

  const proc = bun.spawn(["tmux", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return { stdout, stderr, code };
};

const runProcess = (command: string, args: string[]): Promise<ProcessResult> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      reject(error);
    });

    child.on("close", (code) => {
      resolve({ stdout, stderr, code });
    });
  });

const runTmuxWithNode = (args: string[]): Promise<ProcessResult> => runProcess("tmux", args);

const runTmux = async (
  args: string[],
): Promise<{ stdout: string; stderr: string; code: number | null }> => {
  const bunResult = await runTmuxWithBun(args);
  if (bunResult) {
    return bunResult;
  }

  return runTmuxWithNode(args);
};

const paneActivityState = new Map<string, { fingerprint: string; lastChangeEpoch: number }>();

const sleep = async (ms: number): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, ms));
};

const getProjectConfig = (projectKey?: string | null) =>
  projectKey && projectKey in config.projects
    ? config.projects[projectKey as keyof typeof config.projects]
    : undefined;

const tryCreateTmuxWindow = async (
  session: string,
  taskTitle: string,
  projectKey?: string | null,
): Promise<{ session: string; target: string } | null> => {
  try {
    const label = truncateWindowName(taskTitle);
    const projectConfig = getProjectConfig(projectKey);
    const args = [
      "new-window",
      "-P",
      "-F",
      "#{session_name}:#{window_index}",
      "-t",
      session,
      "-n",
      label,
    ];
    if (projectConfig?.repoPath) {
      args.push("-c", projectConfig.repoPath);
    }

    const result = await runTmux(args);

    if (result.code !== 0) {
      return null;
    }

    const target = result.stdout.trim().split("\n")[0]?.trim();
    if (!target) {
      return null;
    }

    return { session, target };
  } catch {
    return null;
  }
};

const listTmuxSessions = async (): Promise<TmuxSessionRecord[]> => {
  try {
    const sessions = await runTmux(["list-sessions", "-F", "#{session_name}"]);

    if (sessions.code !== 0) {
      return [];
    }

    const sessionNames = sessions.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    const payload: TmuxSessionRecord[] = [];

    for (const session of sessionNames) {
      const windowsResult = await runTmux([
        "list-windows",
        "-t",
        session,
        "-F",
        "#{window_index}:#{window_name}",
      ]);

      const windows =
        windowsResult.code === 0
          ? windowsResult.stdout
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean)
              .map((line) => {
                const [indexRaw, ...nameParts] = line.split(":");
                const index = Number(indexRaw);
                const name = nameParts.join(":") || `window-${indexRaw}`;

                return {
                  index: Number.isFinite(index) ? index : 0,
                  name,
                  target: `${session}:${indexRaw}`,
                };
              })
          : [];

      payload.push({
        session,
        windows,
      });
    }

    return payload;
  } catch {
    return [];
  }
};

const missingTargetPatterns = [
  "can't find session",
  "can't find window",
  "can't find pane",
  "no server running",
];

const isMissingTargetError = (stderr: string): boolean => {
  const lowered = stderr.toLowerCase();
  return missingTargetPatterns.some((pattern) => lowered.includes(pattern));
};

const extractSessionFromTarget = (target: string): string | null => {
  const trimmed = target.trim();
  if (!trimmed) {
    return null;
  }

  const split = trimmed.indexOf(":");
  if (split < 1) {
    return null;
  }

  return trimmed.slice(0, split).trim() || null;
};

const normalizeOpenTarget = (target: string): string | null => {
  const trimmed = target.trim();
  if (!trimmed) {
    return null;
  }

  const withoutPane = trimmed.replace(/\.\d+$/, "");
  if (!/^[a-zA-Z0-9_.:-]+$/.test(withoutPane)) {
    return null;
  }

  return withoutPane;
};

const normalizeControlTarget = (target: string): string | null => {
  const trimmed = target.trim();
  if (!trimmed) {
    return null;
  }
  if (!/^[a-zA-Z0-9_.:-]+$/.test(trimmed)) {
    return null;
  }
  return trimmed;
};

const listTmuxClients = async (): Promise<TmuxClientRecord[]> => {
  try {
    const result = await runTmux([
      "list-clients",
      "-F",
      "#{client_tty}\t#{client_session}\t#{client_termname}\t#{client_activity}",
    ]);
    if (result.code !== 0) {
      return [];
    }

    return result.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [ttyRaw, sessionRaw, termRaw, activityRaw] = line.split("\t");
        const activity = Number(activityRaw);
        return {
          tty: ttyRaw?.trim() ?? "",
          session: sessionRaw?.trim() ?? "",
          termName: termRaw?.trim() ?? "",
          activityEpoch: Number.isFinite(activity) ? activity : 0,
        };
      })
      .filter((client) => client.tty.length > 0);
  } catch {
    return [];
  }
};

const isGhosttyClient = (client: TmuxClientRecord): boolean =>
  client.termName.toLowerCase().includes("ghostty");

const pickGhosttyClient = (clients: TmuxClientRecord[]): TmuxClientRecord | null => {
  const ghosttyClients = clients.filter(isGhosttyClient);
  if (ghosttyClients.length === 0) {
    return null;
  }

  const sorted = [...ghosttyClients].sort((left, right) => {
    return right.activityEpoch - left.activityEpoch;
  });

  return sorted[0] ?? null;
};

const focusExistingTerminal = async (): Promise<string | null> => {
  for (const appName of DEFAULT_TERMINAL_APPS) {
    const result = await runProcess("osascript", ["-e", `tell application "${appName}" to activate`]);
    if (result.code === 0) {
      return appName;
    }
  }
  return null;
};

const retargetGhosttyClient = async (target: string): Promise<{ ok: true; app: string } | { ok: false }> => {
  const session = extractSessionFromTarget(target) ?? target;
  if (!session) {
    return { ok: false };
  }

  const clients = await listTmuxClients();
  const selected = pickGhosttyClient(clients);
  if (!selected) {
    return { ok: false };
  }

  const switched = await runTmux(["switch-client", "-c", selected.tty, "-t", session]);
  if (switched.code !== 0) {
    return { ok: false };
  }

  if (target.includes(":")) {
    const selectedWindow = await runTmux(["select-window", "-t", target]);
    if (selectedWindow.code !== 0) {
      return { ok: false };
    }
  }

  const focusedApp = (await focusExistingTerminal()) ?? "Ghostty";
  return { ok: true, app: focusedApp };
};

const buildOpenTmuxArgs = (target: string): string[] | null => {
  const session = extractSessionFromTarget(target) ?? target;
  if (!session) {
    return null;
  }

  if (!target.includes(":")) {
    return ["new-session", "-A", "-s", session];
  }

  return [
    "new-session",
    "-A",
    "-s",
    session,
    ";",
    "select-window",
    "-t",
    target,
  ];
};

const openTargetInTerminal = async (
  target: string,
): Promise<{ ok: true; app: string; target: string } | { ok: false; error: string }> => {
  const normalized = normalizeOpenTarget(target);
  if (!normalized) {
    return {
      ok: false,
      error: "Invalid tmux target. Expected session:window or session:window.pane.",
    };
  }

  const tmuxArgs = buildOpenTmuxArgs(normalized);
  if (!tmuxArgs) {
    return {
      ok: false,
      error: "Unable to parse tmux target.",
    };
  }

  const reused = await retargetGhosttyClient(normalized);
  if (reused.ok) {
    return {
      ok: true,
      app: reused.app,
      target: normalized,
    };
  }

  for (const appName of DEFAULT_TERMINAL_APPS) {
    const result = await runProcess("open", [
      "-n",
      "-a",
      appName,
      "--args",
      "-e",
      "tmux",
      ...tmuxArgs,
    ]);

    if (result.code === 0) {
      return {
        ok: true,
        app: appName,
        target: normalized,
      };
    }
  }

  return {
    ok: false,
    error: "Unable to launch Ghostty. Make sure it is installed and named Ghostty.",
  };
};

const normalizeTarget = (target: string | null, task: TaskRecord | null): string | null => {
  const preferredSession = task?.tmux_session?.trim() || null;
  const preferredWindow = task?.tmux_window?.trim() || null;
  const explicit = target?.trim() || null;

  const base = explicit || preferredWindow || preferredSession;
  if (!base) {
    return null;
  }

  if (base.includes(":")) {
    return base;
  }

  if (preferredSession && base !== preferredSession) {
    return `${preferredSession}:${base}`;
  }

  return base;
};

const ensureTmuxSession = async (session: string, projectKey?: string | null): Promise<boolean> => {
  const hasSession = await runTmux(["has-session", "-t", session]);
  if (hasSession.code === 0) {
    return true;
  }

  const projectConfig = getProjectConfig(projectKey);

  const createArgs = ["new-session", "-d", "-s", session];
  if (projectConfig?.repoPath) {
    createArgs.push("-c", projectConfig.repoPath);
  }

  const created = await runTmux(createArgs);
  return created.code === 0;
};

const getPaneCurrentCommand = async (target: string): Promise<string | null> => {
  const result = await runTmux(["display-message", "-p", "-t", target, "#{pane_current_command}"]);
  if (result.code !== 0) {
    return null;
  }

  const command = result.stdout.trim().split("\n")[0]?.trim();
  return command || null;
};

const isAgentCommand = (command: string | null): boolean => {
  if (!command) {
    return false;
  }

  if ((config.agent.readyCommands as readonly string[]).includes(command)) {
    return true;
  }

  return /^\d+\.\d+\.\d+([.-][a-z0-9]+)?$/i.test(command);
};

const getAgentBootstrapCommand = (task: TaskRecord | null, projectKey?: string | null): string => {
  const projectConfig = getProjectConfig(task?.project_key ?? projectKey ?? null);
  return projectConfig?.agentBootstrapCommand?.trim() || config.agent.bootstrapCommand;
};

const waitForAgentReady = async (target: string): Promise<boolean> => {
  const startedAt = Date.now();
  while (Date.now() - startedAt < config.agent.startupTimeoutMs) {
    const command = await getPaneCurrentCommand(target);
    if (isAgentCommand(command)) {
      return true;
    }
    await sleep(config.agent.startupPollMs);
  }
  return false;
};

const ensureAgentInTarget = async (
  target: string,
  task: TaskRecord | null,
  projectKey?: string | null,
): Promise<void> => {
  const current = await getPaneCurrentCommand(target);
  if (isAgentCommand(current)) {
    return;
  }

  const bootstrap = getAgentBootstrapCommand(task, projectKey).trim();
  if (!bootstrap) {
    return;
  }

  const boot = await runTmux(["send-keys", "-t", target, bootstrap, "Enter"]);
  if (boot.code !== 0) {
    throw new Error(boot.stderr.trim() || `Failed to bootstrap agent in ${target}`);
  }

  const ready = await waitForAgentReady(target);
  if (!ready) {
    const after = await getPaneCurrentCommand(target);
    throw new Error(
      `Agent did not start in ${target}. Current command: ${after ?? "unknown"}. Check COMMAND_CENTER_AGENT_BOOTSTRAP.`,
    );
  }
};

const capturePaneText = async (target: string, lines = 24): Promise<string> => {
  const start = `-${Math.max(5, Math.min(lines, 300))}`;
  const alt = await runTmux(["capture-pane", "-p", "-a", "-J", "-t", target, "-S", start]);
  if (alt.code === 0) {
    return alt.stdout.replace(/\s+$/, "");
  }

  const normal = await runTmux(["capture-pane", "-p", "-J", "-t", target, "-S", start]);
  if (normal.code !== 0) {
    return "";
  }
  return normal.stdout.replace(/\s+$/, "");
};

const latestNonEmptyLine = (output: string): string => {
  const lines = output.split("\n").map((line) => line.trim());
  for (let idx = lines.length - 1; idx >= 0; idx -= 1) {
    if (lines[idx]) {
      return lines[idx];
    }
  }
  return "";
};

const sendToTarget = async (
  target: string,
  message: string,
  submitAsAgent: boolean,
): Promise<{ stdout: string; stderr: string; code: number | null }> => {
  const beforePreview = latestNonEmptyLine(await capturePaneText(target, 8));

  const literal = await runTmux(["send-keys", "-t", target, "-l", message]);
  if (literal.code !== 0) {
    return literal;
  }

  const submitKey = submitAsAgent ? config.agent.submitKey : "C-m";
  const submit = await runTmux(["send-keys", "-t", target, submitKey]);
  if (submit.code !== 0) {
    if (submitAsAgent && submitKey !== "C-m") {
      return runTmux(["send-keys", "-t", target, "C-m"]);
    }
    return submit;
  }

  if (submitAsAgent) {
    await sleep(120);
    const afterPreview = latestNonEmptyLine(await capturePaneText(target, 8));
    if (afterPreview === beforePreview) {
      const fallbackKey = submitKey === "C-m" ? "C-j" : "C-m";
      const fallback = await runTmux(["send-keys", "-t", target, fallbackKey]);
      if (fallback.code !== 0) {
        return fallback;
      }
    }
  }

  return submit;
};

const listTmuxActivity = async (limit: number, lines: number): Promise<TmuxActivityRecord[]> => {
  try {
    const panes = await runTmux([
      "list-panes",
      "-a",
      "-F",
      "#{session_name}\t#{window_index}\t#{pane_index}\t#{pane_activity}\t#{pane_current_command}",
    ]);

    if (panes.code !== 0) {
      return [];
    }

    const parsed = panes.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [session, windowRaw, paneRaw, _activityRaw, currentCommand] = line.split("\t");
        const window = Number(windowRaw);
        const pane = Number(paneRaw);
        return {
          session: session ?? "",
          window: Number.isFinite(window) ? window : 0,
          pane: Number.isFinite(pane) ? pane : 0,
          current_command: currentCommand?.trim() || null,
        };
      })
      .slice(0, 200);

    const activities = await Promise.all(
      parsed.map(async (pane) => {
        const target = `${pane.session}:${pane.window}.${pane.pane}`;
        const output = await capturePaneText(target, lines);
        const nowEpoch = Math.floor(Date.now() / 1000);
        const preview = latestNonEmptyLine(output);
        const fingerprint = `${output.length}:${preview}:${pane.current_command ?? ""}`;
        const previous = paneActivityState.get(target);
        let activityEpoch = previous?.lastChangeEpoch ?? nowEpoch;
        if (!previous || previous.fingerprint !== fingerprint) {
          activityEpoch = nowEpoch;
          paneActivityState.set(target, {
            fingerprint,
            lastChangeEpoch: activityEpoch,
          });
        }

        return {
          target,
          session: pane.session,
          window: pane.window,
          pane: pane.pane,
          current_command: pane.current_command,
          activity_epoch: activityEpoch,
          preview,
          output,
        } satisfies TmuxActivityRecord;
      }),
    );

    return activities
      .sort((a, b) => b.activity_epoch - a.activity_epoch)
      .slice(0, Math.max(1, Math.min(limit, 100)));
  } catch {
    return [];
  }
};

const parseTaskPatch = (payload: unknown): TaskPatchInput => {
  if (!payload || typeof payload !== "object") {
    return {};
  }

  const raw = payload as Record<string, unknown>;
  const patch: TaskPatchInput = {};

  const assignString = (key: keyof TaskPatchInput) => {
    const value = raw[key as string];
    if (value === undefined) {
      return;
    }
    if (value === null) {
      (patch as Record<string, unknown>)[key] = null;
      return;
    }
    if (typeof value === "string") {
      (patch as Record<string, unknown>)[key] = value.trim();
    }
  };

  assignString("title");
  assignString("description");
  assignString("due_date");
  assignString("plan_path");
  assignString("test_results_path");
  assignString("tmux_session");
  assignString("tmux_window");
  assignString("git_branch");
  assignString("assignee_key");
  assignString("assignee_name");
  assignString("project_key");

  if (typeof raw.is_pinned === "boolean") {
    patch.is_pinned = raw.is_pinned;
  }

  if (typeof raw.status === "string" && STATUS_SET.has(raw.status)) {
    patch.status = raw.status as TaskRecord["status"];
  }

  if (typeof raw.priority === "string" && PRIORITY_SET.has(raw.priority.toLowerCase())) {
    patch.priority = raw.priority.toLowerCase();
  }

  if (Array.isArray(raw.commits)) {
    patch.commits = raw.commits.map((item) => String(item).trim()).filter(Boolean);
  }

  if (raw.pr_info === null) {
    patch.pr_info = null;
  } else if (raw.pr_info && typeof raw.pr_info === "object") {
    const pr = raw.pr_info as Record<string, unknown>;
    patch.pr_info = {
      number: typeof pr.number === "number" ? pr.number : undefined,
      url: typeof pr.url === "string" ? pr.url : undefined,
      status: typeof pr.status === "string" ? pr.status : undefined,
    };
  }

  return patch;
};

const parseTaskCreate = (payload: unknown): TaskCreateInput | null => {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const raw = payload as Record<string, unknown>;
  if (typeof raw.title !== "string" || !raw.title.trim()) {
    return null;
  }
  if (typeof raw.project_key !== "string" || !raw.project_key.trim()) {
    return null;
  }

  const create: TaskCreateInput = {
    title: raw.title.trim(),
    project_key: raw.project_key.trim(),
  };

  const patch = parseTaskPatch(raw);
  Object.assign(create, patch);

  return create;
};

const toInt = (value: unknown): number | null => {
  if (typeof value !== "string") {
    return null;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const parseLimit = (value: unknown): number | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    return undefined;
  }
  return Math.max(1, Math.min(parsed, 200));
};

const parseTaskId = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
};

const parseBoolQuery = (value: unknown): boolean | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  if (["1", "true", "yes", "on"].includes(value.toLowerCase())) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(value.toLowerCase())) {
    return false;
  }
  return undefined;
};

const main = async (): Promise<void> => {
  const store = await createDataStore();

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", async (_req, res) => {
    const dbHealth = await store.health();
    const body: HealthResponse = {
      ok: true,
      db: dbHealth,
    };
    res.json(body);
  });

  app.get("/api/tasks", async (req, res) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const project_key =
        typeof req.query.project_key === "string" ? req.query.project_key : undefined;
      const include_archived = parseBoolQuery(req.query.include_archived);
      const archived_only = parseBoolQuery(req.query.archived);

      const tasks = await store.listTasks({
        status,
        project_key,
        include_archived: include_archived ?? false,
        archived_only: archived_only ?? false,
      });

      res.json({ tasks });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/tasks/:id", async (req, res) => {
    try {
      const id = toInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: "Invalid task id" });
        return;
      }

      const task = await store.getTask(id);
      if (!task) {
        res.status(404).json({ error: "Task not found" });
        return;
      }

      res.json({ task });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/tasks", async (req, res) => {
    try {
      const create = parseTaskCreate(req.body);
      if (!create) {
        res.status(400).json({
          error: "Invalid payload. Required: { title: string, project_key: string }",
        });
        return;
      }

      const task = await store.createTask(create);
      res.status(201).json({ task });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.patch("/api/tasks/:id", async (req, res) => {
    try {
      const id = toInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: "Invalid task id" });
        return;
      }

      const existing = await store.getTask(id);
      if (!existing) {
        res.status(404).json({ error: "Task not found" });
        return;
      }

      const patch = parseTaskPatch(req.body);
      const statusChangedToTodo = patch.status === "todo" && existing.status !== "todo";

      let task = await store.patchTask(id, patch);
      if (!task) {
        res.status(404).json({ error: "Task not found" });
        return;
      }

      if (statusChangedToTodo) {
        const mapped = config.projects[task.project_key as keyof typeof config.projects]?.tmuxSession;
        const currentSession = task.tmux_session ?? mapped;

        if (currentSession && !task.tmux_window) {
          const created = await tryCreateTmuxWindow(currentSession, task.title, task.project_key);
          if (created) {
            const updated = await store.patchTask(id, {
              tmux_session: created.session,
              tmux_window: created.target,
            });
            if (updated) {
              task = updated;
            }
            try {
              await ensureAgentInTarget(created.target, task);
            } catch {
              // keep status update successful even if agent bootstrap is unavailable
            }
          }
        } else if (currentSession && !task.tmux_session) {
          const updated = await store.patchTask(id, { tmux_session: currentSession });
          if (updated) {
            task = updated;
          }
        }
      }

      res.json({ task });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/tasks/:id/archive", async (req, res) => {
    try {
      const id = toInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: "Invalid task id" });
        return;
      }

      const archived =
        typeof (req.body as { archived?: unknown }).archived === "boolean"
          ? Boolean((req.body as { archived?: unknown }).archived)
          : true;

      const task = await store.archiveTask(id, archived);
      if (!task) {
        res.status(404).json({ error: "Task not found" });
        return;
      }

      res.json({ task });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete("/api/tasks/:id", async (req, res) => {
    try {
      const id = toInt(req.params.id);
      if (!id) {
        res.status(400).json({ error: "Invalid task id" });
        return;
      }

      const deleted = await store.deleteTask(id);
      if (!deleted) {
        res.status(404).json({ error: "Task not found" });
        return;
      }

      res.json({ ok: true, id });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/context/meetings", async (req, res) => {
    try {
      const project_key =
        typeof req.query.project_key === "string" ? req.query.project_key : undefined;
      const from = typeof req.query.from === "string" ? req.query.from : undefined;
      const to = typeof req.query.to === "string" ? req.query.to : undefined;
      const meetings = await store.listMeetings({ project_key, from, to });
      res.json({ meetings });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/context/messages", async (req, res) => {
    try {
      const from = typeof req.query.from === "string" ? req.query.from : undefined;
      const to = typeof req.query.to === "string" ? req.query.to : undefined;
      const limit = parseLimit(req.query.limit);
      const messages = await store.listMessages({ from, to, limit });
      res.json({ messages });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/tmux/activity", async (req, res) => {
    const limit = parseLimit(req.query.limit) ?? 5;
    const lines = parseLimit(req.query.lines) ?? 24;
    const activities = await listTmuxActivity(limit, lines);
    res.json({ activities });
  });

  app.post("/api/tmux/open", async (req, res) => {
    const { target } = req.body as { target?: unknown };

    if (typeof target !== "string" || !target.trim()) {
      res.status(400).json({ error: "target is required" });
      return;
    }

    try {
      const result = await openTargetInTerminal(target);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }

      res.json({
        ok: true,
        target: result.target,
        app: result.app,
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/tmux/stop", async (req, res) => {
    const { target } = req.body as { target?: unknown };

    if (typeof target !== "string" || !target.trim()) {
      res.status(400).json({ error: "target is required" });
      return;
    }

    const normalized = normalizeControlTarget(target);
    if (!normalized) {
      res.status(400).json({ error: "Invalid tmux target." });
      return;
    }

    try {
      const interrupt = await runTmux(["send-keys", "-t", normalized, "C-c"]);
      if (interrupt.code !== 0) {
        res.status(400).json({
          error: interrupt.stderr.trim() || `Failed to stop ${normalized}`,
          code: interrupt.code,
        });
        return;
      }

      res.json({ ok: true, target: normalized });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/tmux/send", async (req, res) => {
    const { target, keys, task_id } = req.body as {
      target?: unknown;
      keys?: unknown;
      task_id?: unknown;
    };

    if (typeof keys !== "string" || !keys.trim()) {
      res.status(400).json({ error: "keys is required" });
      return;
    }

    try {
      const taskId = parseTaskId(task_id);
      let task: TaskRecord | null = null;
      if (taskId) {
        task = await store.getTask(taskId);
        if (!task) {
          res.status(404).json({ error: "Task not found" });
          return;
        }
      }

      const normalizedTarget = normalizeTarget(typeof target === "string" ? target : null, task);
      if (!normalizedTarget) {
        res.status(400).json({
          error: "No tmux target set. Set tmux_session on the task first.",
        });
        return;
      }

      let sendTarget = normalizedTarget;
      let activeTask = task;
      const sessionFromTask = activeTask?.tmux_session?.trim() || null;
      const hasTaskWindow = Boolean(activeTask?.tmux_window?.trim());
      let createdWindow = false;

      if (activeTask && sessionFromTask && !hasTaskWindow) {
        const ensured = await ensureTmuxSession(sessionFromTask, activeTask.project_key);
        if (!ensured) {
          res.status(400).json({
            error: `Unable to access or create tmux session: ${sessionFromTask}`,
          });
          return;
        }

        const created = await tryCreateTmuxWindow(
          sessionFromTask,
          activeTask.title,
          activeTask.project_key,
        );
        if (!created) {
          res.status(400).json({
            error: `Unable to create tmux window in session: ${sessionFromTask}`,
          });
          return;
        }

        sendTarget = created.target;
        createdWindow = true;
        const updated = await store.patchTask(activeTask.id, {
          tmux_session: created.session,
          tmux_window: created.target,
        });
        if (updated) {
          activeTask = updated;
        }
      }

      try {
        await ensureAgentInTarget(sendTarget, activeTask);
      } catch (error) {
        res.status(400).json({
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      const sendMessage = keys.trim();
      const preSendCommand = await getPaneCurrentCommand(sendTarget);
      const submitAsAgent = isAgentCommand(preSendCommand);
      let result = await sendToTarget(sendTarget, sendMessage, submitAsAgent);

      if (result.code !== 0) {
        const recoverySession =
          activeTask?.tmux_session?.trim() || extractSessionFromTarget(sendTarget) || null;
        if (!recoverySession || !isMissingTargetError(result.stderr)) {
          res.status(400).json({
            error: result.stderr.trim() || "tmux send failed",
            code: result.code,
          });
          return;
        }

        const ensured = await ensureTmuxSession(recoverySession, activeTask?.project_key);
        if (!ensured) {
          res.status(400).json({
            error: `Unable to access or create tmux session: ${recoverySession}`,
          });
          return;
        }

        const created = await tryCreateTmuxWindow(
          recoverySession,
          activeTask?.title ?? "task",
          activeTask?.project_key,
        );
        if (!created) {
          res.status(400).json({
            error: `Unable to create tmux window in session: ${recoverySession}`,
          });
          return;
        }

        sendTarget = created.target;
        createdWindow = true;

        try {
          await ensureAgentInTarget(sendTarget, activeTask);
        } catch (error) {
          res.status(400).json({
            error: error instanceof Error ? error.message : String(error),
          });
          return;
        }

        const retryCommand = await getPaneCurrentCommand(sendTarget);
        const retryAsAgent = isAgentCommand(retryCommand);
        result = await sendToTarget(sendTarget, sendMessage, retryAsAgent);
        if (result.code !== 0) {
          res.status(400).json({
            error: result.stderr.trim() || "tmux send failed after creating a window",
            code: result.code,
          });
          return;
        }

        if (activeTask) {
          const updated = await store.patchTask(activeTask.id, {
            tmux_session: recoverySession,
            tmux_window: sendTarget,
          });
          if (updated) {
            activeTask = updated;
          }
        }
      } else if (activeTask) {
        const sessionInTarget = extractSessionFromTarget(sendTarget);
        const patch: TaskPatchInput = {};

        if (sessionInTarget && sessionInTarget !== activeTask.tmux_session) {
          patch.tmux_session = sessionInTarget;
        }
        if (sendTarget.includes(":") && sendTarget !== activeTask.tmux_window) {
          patch.tmux_window = sendTarget;
        }

        if (Object.keys(patch).length > 0) {
          const updated = await store.patchTask(activeTask.id, patch);
          if (updated) {
            activeTask = updated;
          }
        }
      }

      res.json({
        ok: true,
        target: sendTarget,
        created_window: createdWindow,
        task: activeTask ?? undefined,
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/tmux/sessions", async (_req, res) => {
    const sessions = await listTmuxSessions();
    res.json({ sessions });
  });

  app.post("/api/tmux/create-window", async (req, res) => {
    const { session, name, project_key } = req.body as {
      session?: unknown;
      name?: unknown;
      project_key?: unknown;
    };

    if (typeof session !== "string" || !session.trim()) {
      res.status(400).json({ error: "session is required" });
      return;
    }

    if (typeof name !== "string" || !name.trim()) {
      res.status(400).json({ error: "name is required" });
      return;
    }

    const sessionName = session.trim();
    const projectKey = typeof project_key === "string" ? project_key : null;
    const ensured = await ensureTmuxSession(sessionName, projectKey);
    if (!ensured) {
      res.status(400).json({ error: `Unable to access or create tmux session: ${sessionName}` });
      return;
    }

    const created = await tryCreateTmuxWindow(sessionName, name.trim(), projectKey);
    if (!created) {
      res.status(400).json({ error: "Unable to create tmux window" });
      return;
    }

    let bootstrapped = false;
    try {
      await ensureAgentInTarget(created.target, null, projectKey);
      bootstrapped = true;
    } catch {
      bootstrapped = false;
    }

    res.json({
      ok: true,
      session: created.session,
      target: created.target,
      bootstrapped,
    });
  });

  // --- Dev Chat endpoints ---

  const devChatTarget = (): string =>
    `${config.devChat.session}:${config.devChat.window}`;

  const resolveActivePaneTarget = async (target: string): Promise<string> => {
    const panes = await runTmux([
      "list-panes",
      "-t",
      target,
      "-F",
      "#{pane_active}\t#{session_name}:#{window_index}.#{pane_index}",
    ]);

    if (panes.code !== 0) {
      return target;
    }

    const lines = panes.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      return target;
    }

    const active = lines.find((line) => line.startsWith("1\t")) ?? lines[0];
    const paneTarget = active.split("\t")[1]?.trim();
    return paneTarget || target;
  };

  const ensureDevChatWindow = async (): Promise<string> => {
    const session = config.devChat.session;
    const windowName = config.devChat.window;
    const target = devChatTarget();

    // Check if window already exists
    const check = await runTmux(["has-session", "-t", target]);
    if (check.code === 0) {
      // Session exists — check if the specific window exists
      const winCheck = await runTmux([
        "list-windows",
        "-t",
        session,
        "-F",
        "#{window_name}",
      ]);
      if (winCheck.code === 0 && winCheck.stdout.split("\n").some((l) => l.trim() === windowName)) {
        return resolveActivePaneTarget(target);
      }
    }

    // Ensure session exists
    await ensureTmuxSession(session);

    // Check windows again after session ensure
    const winList = await runTmux([
      "list-windows",
      "-t",
      session,
      "-F",
      "#{window_name}",
    ]);
    if (winList.code === 0 && winList.stdout.split("\n").some((l) => l.trim() === windowName)) {
      return resolveActivePaneTarget(target);
    }

    // Create the window
    const createArgs = [
      "new-window",
      "-t",
      session,
      "-n",
      windowName,
    ];
    if (config.devChat.repoPath) {
      createArgs.push("-c", config.devChat.repoPath);
    }
    const created = await runTmux(createArgs);
    if (created.code !== 0) {
      throw new Error(`Failed to create dev-chat window: ${created.stderr.trim()}`);
    }

    return resolveActivePaneTarget(target);
  };

  app.post("/api/dev-chat/send", async (req, res) => {
    const { message } = req.body as { message?: unknown };

    if (typeof message !== "string" || !message.trim()) {
      res.status(400).json({ error: "message is required" });
      return;
    }

    try {
      const target = await ensureDevChatWindow();

      await ensureAgentInTarget(target, null);
      const result = await sendToTarget(target, message.trim(), true);

      if (result.code !== 0) {
        res.status(400).json({
          error: result.stderr.trim() || "Failed to send to dev-chat",
          code: result.code,
        });
        return;
      }

      res.json({ ok: true, target });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/dev-chat/stop", async (_req, res) => {
    try {
      const target = await ensureDevChatWindow();
      const interrupt = await runTmux(["send-keys", "-t", target, "C-c"]);
      if (interrupt.code !== 0) {
        res.status(400).json({
          error: interrupt.stderr.trim() || "Failed to stop dev-chat command",
          code: interrupt.code,
        });
        return;
      }

      res.json({ ok: true, target });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/dev-chat/open", async (_req, res) => {
    try {
      const target = await ensureDevChatWindow();
      const result = await openTargetInTerminal(target);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }

      res.json({ ok: true, target: result.target, app: result.app });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/dev-chat/output", async (req, res) => {
    const lines = parseLimit(req.query.lines) ?? 50;

    try {
      const target = await ensureDevChatWindow();
      const output = await capturePaneText(target, lines);
      res.json({ output, target });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.listen(config.server.port, () => {
    console.log(`Command Center API on http://localhost:${config.server.port}`);
    console.log(`Data mode: ${store.mode}`);
  });
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
