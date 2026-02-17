import "dotenv/config";

const parseBool = (value: string | undefined, fallback: boolean): boolean => {
  if (!value) {
    return fallback;
  }
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
};

export const config = {
  db: {
    host: process.env.COMMAND_CENTER_DB_HOST ?? "localhost",
    port: Number(process.env.COMMAND_CENTER_DB_PORT ?? 5432),
    user: process.env.COMMAND_CENTER_DB_USER ?? "postgres",
    database: process.env.COMMAND_CENTER_DB_NAME ?? "command_center",
    password: process.env.COMMAND_CENTER_DB_PASSWORD ?? "",
    ssl: parseBool(process.env.COMMAND_CENTER_DB_SSL, false),
  },
  projects: {
    klemtek: {
      tmuxSession: process.env.COMMAND_CENTER_PROJECT_KLEMTEK_SESSION ?? "default",
      repoPath: process.env.COMMAND_CENTER_PROJECT_KLEMTEK_PATH ?? "",
      agentBootstrapCommand: process.env.COMMAND_CENTER_AGENT_BOOTSTRAP_KLEMTEK,
    },
    corban: {
      tmuxSession: process.env.COMMAND_CENTER_PROJECT_CORBAN_SESSION ?? "corban",
      repoPath: process.env.COMMAND_CENTER_PROJECT_CORBAN_PATH ?? "",
      agentBootstrapCommand: process.env.COMMAND_CENTER_AGENT_BOOTSTRAP_CORBAN,
    },
    urbit: {
      tmuxSession: process.env.COMMAND_CENTER_PROJECT_URBIT_SESSION ?? "urbit",
      repoPath: process.env.COMMAND_CENTER_PROJECT_URBIT_PATH ?? "",
      agentBootstrapCommand: process.env.COMMAND_CENTER_AGENT_BOOTSTRAP_URBIT,
    },
  },
  agent: {
    bootstrapCommand:
      process.env.COMMAND_CENTER_AGENT_BOOTSTRAP ?? "claude --dangerously-skip-permissions",
    submitKey: process.env.COMMAND_CENTER_AGENT_SUBMIT_KEY?.trim() || "C-m",
    readyCommands: ["claude", "codex"],
    startupTimeoutMs: Number(process.env.COMMAND_CENTER_AGENT_STARTUP_TIMEOUT_MS ?? 12_000),
    startupPollMs: Number(process.env.COMMAND_CENTER_AGENT_STARTUP_POLL_MS ?? 250),
  },
  devChat: {
    session:
      process.env.COMMAND_CENTER_DEV_CHAT_SESSION ??
      process.env.COMMAND_CENTER_PROJECT_URBIT_SESSION ??
      "urbit",
    window: process.env.COMMAND_CENTER_DEV_CHAT_WINDOW ?? "dev-chat",
    repoPath:
      process.env.COMMAND_CENTER_DEV_CHAT_PATH ??
      process.env.COMMAND_CENTER_PROJECT_URBIT_PATH ??
      "/Users/philipgalebach/coding-projects/URBIT",
  },
  server: {
    port: Number(process.env.COMMAND_CENTER_PORT ?? 3001),
  },
  polling: {
    tasksIntervalMs: 15_000,
    tmuxIntervalMs: 10_000,
  },
  useMockData: parseBool(process.env.COMMAND_CENTER_USE_MOCK, true),
} as const;

export type ProjectKey = keyof typeof config.projects;
