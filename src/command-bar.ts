import type { TaskRecord } from "./types";
import { resolveTaskTarget } from "./tmux-target";

type CommandBarOptions = {
  selectedTask: TaskRecord | null;
  onSend: (task: TaskRecord, command: string) => Promise<{ target: string }>;
  onToast: (message: string, kind?: "error") => void;
};

export const renderCommandBar = (container: HTMLElement, options: CommandBarOptions): void => {
  const selected = options.selectedTask;
  const target = resolveTaskTarget(selected);

  // Save input state before re-render
  const prevInput = container.querySelector<HTMLInputElement>(".command-bar .text-input");
  const savedValue = prevInput?.value ?? "";
  const hadFocus = prevInput === document.activeElement;
  const savedSelection = hadFocus ? [prevInput!.selectionStart, prevInput!.selectionEnd] : null;

  const bar = document.createElement("div");
  bar.className = `command-bar${selected ? "" : " hidden"}`;

  if (!selected) {
    container.replaceChildren(bar);
    return;
  }

  const label = document.createElement("span");
  label.className = "target-label";
  label.textContent = "send to";

  const targetChip = document.createElement("span");
  targetChip.className = `target-chip${target ? "" : " no-target"}`;
  targetChip.textContent = target ?? "no target";

  const input = document.createElement("input");
  input.className = "text-input";
  input.placeholder = "Type a command for this task...";
  input.value = savedValue;

  const button = document.createElement("button");
  button.className = "button";
  button.textContent = "Send";

  const send = async () => {
    const command = input.value.trim();
    if (!command) {
      return;
    }

    if (!target) {
      options.onToast("No tmux target for this task.", "error");
      return;
    }

    button.disabled = true;
    try {
      const result = await options.onSend(selected, command);
      options.onToast(`Sent to ${result.target}`);
      input.value = "";
    } catch (error) {
      options.onToast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      button.disabled = false;
    }
  };

  button.addEventListener("click", () => {
    void send();
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void send();
    }
  });

  bar.append(label, targetChip, input, button);
  container.replaceChildren(bar);

  // Restore focus + cursor position
  if (hadFocus && savedSelection) {
    input.focus();
    input.setSelectionRange(savedSelection[0], savedSelection[1]);
  }
};
