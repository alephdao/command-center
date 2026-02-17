type DevChatOptions = {
  output: string;
  expanded: boolean;
  sending: boolean;
  stopping: boolean;
  target: string;
  onToggle: () => void;
  onOpen: () => void;
  onSend: (message: string) => void;
  onStop: () => void;
};

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");

const EMPTY_OUTPUT_HTML = '<span class="empty-state">No output yet. Send a message to start.</span>';

const updateLog = (log: HTMLPreElement, output: string, forceBottom = false): void => {
  const previousOutput = log.dataset.output ?? "";
  const shouldStickToBottom =
    forceBottom || log.scrollHeight - log.scrollTop - log.clientHeight <= 16;

  if (previousOutput !== output) {
    log.innerHTML = output ? escapeHtml(output) : EMPTY_OUTPUT_HTML;
    log.dataset.output = output;
  }

  if (shouldStickToBottom) {
    log.scrollTop = log.scrollHeight;
  }
};

export const renderDevChat = (container: HTMLElement, options: DevChatOptions): void => {
  // Incremental update: if already expanded, just patch log + button state
  const existingLog = container.querySelector<HTMLPreElement>(".dev-chat-log");
  const existingInput = container.querySelector<HTMLInputElement>(".dev-chat-input .text-input");
  if (existingLog && existingInput && options.expanded) {
    updateLog(existingLog, options.output);

    const targetChip = container.querySelector<HTMLElement>(".dev-chat-header .target-chip");
    if (targetChip) {
      targetChip.textContent = options.target;
    }

    const sendBtn = container.querySelector<HTMLButtonElement>(".dev-chat-input .button.send");
    if (sendBtn) {
      sendBtn.textContent = options.sending ? "Sending..." : "Send";
      sendBtn.disabled = options.sending || options.stopping;
    }

    const stopBtn = container.querySelector<HTMLButtonElement>(".dev-chat-input .button.stop");
    if (stopBtn) {
      stopBtn.textContent = options.stopping ? "Stopping..." : "Stop";
      stopBtn.disabled = options.stopping;
    }

    return;
  }

  // Full render (collapsed, or first expand)
  const panel = document.createElement("section");
  panel.className = "panel dev-chat";

  const header = document.createElement("div");
  header.className = "panel-header dev-chat-header";
  header.innerHTML = `
    <button class="dev-chat-toggle" type="button">
      <span>Dev Chat</span>
      <div class="right">
        <span class="target-chip" style="font-size:10px;padding:2px 6px;">${escapeHtml(options.target)}</span>
        <span class="dev-chat-chevron">${options.expanded ? "\u25B2" : "\u25BC"}</span>
      </div>
    </button>
    <button
      class="dev-chat-open-icon"
      type="button"
      title="Open in Ghostty"
      aria-label="Open Dev Chat in Ghostty"
    >
      &#8599;
    </button>
  `;
  const toggleButton = header.querySelector<HTMLButtonElement>(".dev-chat-toggle");
  toggleButton?.addEventListener("click", options.onToggle);
  const headerOpenButton = header.querySelector<HTMLButtonElement>(".dev-chat-open-icon");
  headerOpenButton?.addEventListener("click", options.onOpen);
  panel.append(header);

  if (!options.expanded) {
    container.replaceChildren(panel);
    return;
  }

  const log = document.createElement("pre");
  log.className = "dev-chat-log";
  panel.append(log);

  const inputBar = document.createElement("div");
  inputBar.className = "dev-chat-input";

  const input = document.createElement("input");
  input.className = "text-input";
  input.placeholder = "Message the dev agent...";

  const button = document.createElement("button");
  button.className = "button send";
  button.textContent = options.sending ? "Sending..." : "Send";
  button.disabled = options.sending || options.stopping;

  const stopButton = document.createElement("button");
  stopButton.className = "button danger stop";
  stopButton.textContent = options.stopping ? "Stopping..." : "Stop";
  stopButton.disabled = options.stopping;

  const openButton = document.createElement("button");
  openButton.className = "button secondary open";
  openButton.textContent = "Open";

  const send = () => {
    if (button.disabled) {
      return;
    }
    const msg = input.value.trim();
    if (!msg) return;
    options.onSend(msg);
    input.value = "";
  };

  const stop = () => {
    if (stopButton.disabled) {
      return;
    }
    options.onStop();
  };

  const open = () => {
    options.onOpen();
  };

  button.addEventListener("click", send);
  stopButton.addEventListener("click", stop);
  openButton.addEventListener("click", open);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      send();
    }
  });

  inputBar.append(input, button, stopButton, openButton);
  panel.append(inputBar);

  container.replaceChildren(panel);
  updateLog(log, options.output, true);
};
