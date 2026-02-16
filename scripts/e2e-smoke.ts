import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";

type ProcSpec = {
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
};

const startProcess = (spec: ProcSpec): ChildProcessWithoutNullStreams => {
  const child = spawn(spec.command, spec.args, {
    env: {
      ...process.env,
      ...spec.env,
    },
    stdio: "pipe",
  });

  child.stdout.on("data", (chunk) => {
    process.stdout.write(`[${spec.name}] ${chunk}`);
  });

  child.stderr.on("data", (chunk) => {
    process.stderr.write(`[${spec.name}] ${chunk}`);
  });

  child.on("error", (error) => {
    process.stderr.write(`[${spec.name}] failed: ${error.message}\n`);
  });

  return child;
};

const waitForHttp = async (url: string, timeoutMs = 30_000): Promise<void> => {
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status < 500) {
        return;
      }
    } catch {
      // keep waiting
    }

    await delay(400);
  }

  throw new Error(`Timed out waiting for ${url}`);
};

const stopProcess = (child: ChildProcessWithoutNullStreams): void => {
  if (child.exitCode === null) {
    child.kill("SIGTERM");
  }
};

const run = async (): Promise<void> => {
  const server = startProcess({
    name: "server",
    command: "bun",
    args: ["run", "server:start"],
    env: {
      COMMAND_CENTER_USE_MOCK: "true",
      COMMAND_CENTER_PORT: "3001",
    },
  });

  const client = startProcess({
    name: "client",
    command: "bun",
    args: ["run", "client:dev", "--host", "127.0.0.1", "--port", "5173", "--strictPort"],
  });

  try {
    await waitForHttp("http://127.0.0.1:3001/api/health");
    await waitForHttp("http://127.0.0.1:5173");

    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();

    await page.goto("http://127.0.0.1:5173", { waitUntil: "networkidle" });

    await page.locator(".panel-header", { hasText: "Tasks" }).first().waitFor();
    await page.locator(".kanban-col-header", { hasText: "Backlog" }).first().waitFor();
    await page.locator(".kanban-col-header", { hasText: "In Progress" }).first().waitFor();

    await page.getByRole("button", { name: "New Task" }).click();
    await page.locator("#create-title").fill("E2E created task");
    await page.locator("#create-project").selectOption("klemtek");
    await page.locator("#create-submit").click();
    await page.locator(".card", { hasText: "E2E created task" }).first().waitFor();

    await page.getByText("ROI dashboard KPIs").first().click();
    await page.locator("#task-title").waitFor();
    await page.locator("#task-description").fill("Updated in automated smoke test");
    await page.locator("#modal-close").click();

    await page.locator(".panel-header", { hasText: "Tmux Activity" }).first().waitFor();
    await page.locator("#activity-limit").selectOption("10");
    await page.waitForTimeout(1000);
    await page.locator(".activity-item, .card-empty").first().waitFor();

    await page.screenshot({ path: "./archive/e2e-smoke.png", fullPage: true });
    await browser.close();

    process.stdout.write("E2E smoke test passed. Screenshot: archive/e2e-smoke.png\n");
  } finally {
    stopProcess(client);
    stopProcess(server);
    await delay(600);
  }
};

run().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
