/**
 * Local-only External MCP Servers (Built-In MCP Client) HUD panel.
 * Strictly uses .textContent / DOM APIs (zero untrusted innerHTML).
 */

export function initMcpPanel() {
  const endpointEl = document.getElementById("mcp-endpoint-url");
  const copyEndpointBtn = document.getElementById("mcp-copy-endpoint");
  const addForm = document.getElementById("mcp-add-form");
  const nameInput = document.getElementById("mcp-srv-name");
  const transportSelect = document.getElementById("mcp-srv-transport");
  const urlRow = document.getElementById("mcp-url-row");
  const urlInput = document.getElementById("mcp-srv-url");
  const cmdRow = document.getElementById("mcp-cmd-row");
  const cmdInput = document.getElementById("mcp-srv-cmd");
  const argsInput = document.getElementById("mcp-srv-args");
  const serverListEl = document.getElementById("mcp-server-list");
  const runnerWrap = document.getElementById("mcp-runner");
  const runnerServerEl = document.getElementById("mcp-runner-server");
  const toolSelect = document.getElementById("mcp-tool-select");
  const argsTextarea = document.getElementById("mcp-tool-args");
  const runToolBtn = document.getElementById("mcp-run-tool");
  const runPipeBtn = document.getElementById("mcp-run-pipe");
  const outputEl = document.getElementById("mcp-output");
  const statusEl = document.getElementById("mcp-status");

  if (!addForm || !serverListEl || !transportSelect) return;

  let servers = [];
  let selectedServerId = "";

  if (endpointEl) {
    endpointEl.textContent = `${window.location.origin}/mcp`;
  }

  function showStatus(text, isError = false) {
    if (!statusEl) return;
    statusEl.hidden = false;
    statusEl.classList.toggle("err", isError);
    statusEl.textContent = text;
  }

  function syncTransportFields() {
    const isStdio = transportSelect.value === "stdio";
    if (urlRow) urlRow.hidden = isStdio;
    if (cmdRow) cmdRow.hidden = !isStdio;
  }

  function renderRunner() {
    if (!runnerWrap || !toolSelect) return;
    const srv = servers.find((s) => s.id === selectedServerId && s.connected);
    if (!srv) {
      runnerWrap.hidden = true;
      return;
    }
    runnerWrap.hidden = false;
    if (runnerServerEl) {
      runnerServerEl.textContent = `${srv.name} · ${srv.tools.length} tool(s) · ${srv.resources.length} resource(s)`;
    }
    const prevTool = toolSelect.value;
    const frag = document.createDocumentFragment();
    if (srv.tools.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "(No tools advertised)";
      frag.appendChild(opt);
    } else {
      for (const t of srv.tools) {
        const opt = document.createElement("option");
        opt.value = t.name;
        opt.textContent = t.title ? `${t.name} — ${t.title}` : t.name;
        frag.appendChild(opt);
      }
    }
    toolSelect.replaceChildren(frag);
    if (prevTool && srv.tools.some((t) => t.name === prevTool)) {
      toolSelect.value = prevTool;
    }
  }

  function renderServers() {
    if (servers.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state empty-compact";
      empty.textContent =
        "No external MCP servers added yet. Add any Streamable HTTP or Stdio MCP server above to run tools and pipe output to your OLEDs.";
      serverListEl.replaceChildren(empty);
      renderRunner();
      return;
    }

    const frag = document.createDocumentFragment();
    for (const srv of servers) {
      const card = document.createElement("div");
      card.className = "mcp-srv-row";
      card.dataset.id = srv.id;

      const info = document.createElement("div");
      info.className = "mcp-srv-info";

      const titleRow = document.createElement("div");
      titleRow.className = "mcp-srv-head";
      const nameEl = document.createElement("strong");
      nameEl.textContent = srv.name;
      const badge = document.createElement("span");
      badge.className = `role-badge${srv.connected ? " conductor" : ""}`;
      badge.textContent = srv.connected ? `CONNECTED (${srv.tools.length} tools)` : srv.transport.toUpperCase();
      titleRow.append(nameEl, badge);

      const meta = document.createElement("div");
      meta.className = "mono-meta";
      meta.textContent =
        srv.transport === "streamable-http"
          ? srv.url || ""
          : `${srv.command || ""} ${(srv.args || []).join(" ")}`.trim();

      info.append(titleRow, meta);

      const actions = document.createElement("div");
      actions.className = "mcp-srv-actions";

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = srv.connected ? "btn btn-sm" : "btn btn-primary btn-sm";
      toggleBtn.dataset.action = srv.connected ? "mcp-disconnect" : "mcp-connect";
      toggleBtn.textContent = srv.connected ? "Disconnect" : "Connect";
      toggleBtn.addEventListener("click", () =>
        void (srv.connected ? disconnectServer(srv.id) : connectServer(srv.id)),
      );

      actions.appendChild(toggleBtn);
      if (srv.connected) {
        const selectBtn = document.createElement("button");
        selectBtn.type = "button";
        selectBtn.className = "btn btn-ghost btn-sm";
        selectBtn.textContent = "Tools";
        selectBtn.addEventListener("click", () => {
          selectedServerId = srv.id;
          renderRunner();
        });
        actions.appendChild(selectBtn);
      }

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn btn-ghost btn-sm";
      removeBtn.dataset.action = "mcp-remove";
      removeBtn.textContent = "Remove";
      removeBtn.addEventListener("click", () => void removeServer(srv.id));
      actions.appendChild(removeBtn);

      card.append(info, actions);
      frag.appendChild(card);
    }

    serverListEl.replaceChildren(frag);
    if (!selectedServerId || !servers.some((s) => s.id === selectedServerId && s.connected)) {
      const firstConn = servers.find((s) => s.connected);
      selectedServerId = firstConn ? firstConn.id : "";
    }
    renderRunner();
  }

  async function refreshServers() {
    try {
      const res = await fetch("/api/mcp-clients");
      if (!res.ok) return;
      const data = await res.json();
      servers = Array.isArray(data.servers) ? data.servers : [];
      renderServers();
    } catch {
      // Ignore transient fetch errors
    }
  }

  async function connectServer(id) {
    showStatus("Connecting to MCP server…");
    try {
      const res = await fetch(`/api/mcp-clients/${encodeURIComponent(id)}/connect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      selectedServerId = id;
      showStatus(`Connected to ${data.server.name} (${data.server.tools.length} tools).`);
      await refreshServers();
    } catch (err) {
      showStatus(err instanceof Error ? err.message : "Connect failed", true);
    }
  }

  async function disconnectServer(id) {
    try {
      await fetch(`/api/mcp-clients/${encodeURIComponent(id)}/disconnect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      showStatus("Disconnected MCP server.");
      await refreshServers();
    } catch {
      showStatus("Disconnect failed", true);
    }
  }

  async function removeServer(id) {
    try {
      await fetch(`/api/mcp-clients/${encodeURIComponent(id)}`, { method: "DELETE" });
      showStatus("Removed MCP server.");
      await refreshServers();
    } catch {
      showStatus("Remove failed", true);
    }
  }

  async function executeTool(pipeToBoards) {
    if (!selectedServerId || !toolSelect?.value) return;
    let parsedArgs = {};
    const rawArgs = (argsTextarea?.value || "").trim();
    if (rawArgs) {
      try {
        parsedArgs = JSON.parse(rawArgs);
      } catch {
        showStatus("Tool arguments must be valid JSON.", true);
        return;
      }
    }
    showStatus(`Running ${toolSelect.value}…`);
    try {
      const res = await fetch(`/api/mcp-clients/${encodeURIComponent(selectedServerId)}/tools/call`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: toolSelect.value,
          arguments: parsedArgs,
          ...(pipeToBoards ? { sendToBoards: { target: "all", title: toolSelect.value.slice(0, 15), durationMs: 8000 } } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (outputEl) {
        outputEl.hidden = false;
        outputEl.textContent = JSON.stringify(data.result, null, 2);
      }
      showStatus(
        data.pipedToBoards
          ? `Ran ${toolSelect.value} and sent result to OLED boards!`
          : `Ran ${toolSelect.value} successfully.`,
      );
    } catch (err) {
      showStatus(err instanceof Error ? err.message : "Tool call failed", true);
    }
  }

  copyEndpointBtn?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(endpointEl?.textContent || "");
      copyEndpointBtn.textContent = "Copied!";
      setTimeout(() => {
        copyEndpointBtn.textContent = "Copy Endpoint";
      }, 1400);
    } catch {
      copyEndpointBtn.textContent = "Select & Copy";
    }
  });

  transportSelect.addEventListener("change", syncTransportFields);
  addForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const transport = transportSelect.value;
    const payload = { name: (nameInput?.value || "").trim(), transport };
    if (transport === "streamable-http") {
      payload.url = (urlInput?.value || "").trim();
    } else {
      payload.command = (cmdInput?.value || "").trim();
      const rawArgs = (argsInput?.value || "").trim();
      payload.args = rawArgs ? rawArgs.split(/\s+/) : [];
    }
    try {
      const res = await fetch("/api/mcp-clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (nameInput) nameInput.value = "";
      if (urlInput) urlInput.value = "";
      if (cmdInput) cmdInput.value = "";
      if (argsInput) argsInput.value = "";
      showStatus(`Added MCP server "${data.server.name}".`);
      await refreshServers();
    } catch (err) {
      showStatus(err instanceof Error ? err.message : "Add failed", true);
    }
  });

  runToolBtn?.addEventListener("click", () => void executeTool(false));
  runPipeBtn?.addEventListener("click", () => void executeTool(true));

  syncTransportFields();
  void refreshServers();
}
