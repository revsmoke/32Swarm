import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  parseConductorObject,
  serializeDaemonCommand,
  type ConductorMessage,
  type DaemonCommand,
} from "../src/protocol.js";
import { packWireOptions, QuestionManager } from "../src/questionManager.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import { SwarmStore } from "../src/store.js";

describe("Phase 23: Interactive Hardware Questions (Yes/No & Multiple Choice)", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-q-test-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("packs 2-4 options cleanly into <= 19 ASCII wire chars and round-trips protocol messages", () => {
    expect(packWireOptions(["Yes", "No"])).toBe("Yes|No");
    expect(packWireOptions(["Run", "Dry", "Skip"])).toBe("Run|Dry|Skip");
    expect(packWireOptions(["  Ship|Now ", "Dry-Run 🚀", "Cancel Everything", "Later"])).toSatisfy(
      (packed: string) => {
        const parts = packed.split("|");
        return packed.length <= 19 && parts.length === 4 && parts.every((p) => p.length > 0);
      },
    );

    const askLine = serializeDaemonCommand({
      type: "question_ask",
      mac: "FF:FF:FF:FF:FF:FF",
      qid: 7,
      prompt: "Deploy v2.4 to prod?",
      options: "Yes|No",
      timeoutMs: 45000,
    });
    expect(JSON.parse(askLine)).toEqual({
      type: "question_ask",
      mac: "FF:FF:FF:FF:FF:FF",
      qid: 7,
      prompt: "Deploy v2.4 to ",
      options: "Yes|No",
      timeoutMs: 45000,
    });

    const clearLine = serializeDaemonCommand({ type: "question_clear", qid: 7 });
    expect(JSON.parse(clearLine)).toEqual({ type: "question_clear", qid: 7 });

    const parsed = parseConductorObject({
      type: "question_answer",
      mac: "aa:bb:cc:dd:ee:06",
      qid: 7,
      index: 0,
      option: "Yes",
      cancelled: false,
      via: "espnow",
      rssi: -52,
    });
    expect(parsed).toEqual({
      type: "question_answer",
      mac: "AA:BB:CC:DD:EE:06",
      qid: 7,
      index: 0,
      option: "Yes",
      cancelled: false,
      via: "espnow",
      rssi: -52,
    });
  });

  it("enforces first-answer-wins, emits question_clear, supports cancel and timeout expiry", async () => {
    let now = 10_000;
    const store = new SwarmStore(() => now);
    store.onBoardSeen({
      mac: "AA:BB:CC:DD:00:02",
      role: "satellite",
      slot: 2,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: -48,
      uptime: 1000,
    });

    const sent: DaemonCommand[] = [];
    const qm = new QuestionManager(() => now);

    try {
      // 1. Ask + first answer wins
      const { question: q1, waitForResolution: wait1 } = qm.askQuestion(
        { prompt: "Ship v2.4?", options: ["Ship It", "Hold Back"], target: "all", timeoutMs: 30000 },
        store,
        (c) => sent.push(c),
      );
      expect(q1.id).toBe(1);
      expect(q1.status).toBe("pending");
      expect(sent.some((c) => c.type === "question_ask" && c.qid === 1)).toBe(true);

      now = 12_500;
      sent.length = 0;
      const resolved1 = qm.resolveQuestion(
        1,
        { index: 0, cancelled: false, mac: "AA:BB:CC:DD:00:02", via: "espnow" },
        store,
        (c) => sent.push(c),
      );
      expect(resolved1?.status).toBe("answered");
      expect(resolved1?.answerIndex).toBe(0);
      expect(resolved1?.answerText).toBe("Ship It");
      expect(resolved1?.answeredVia).toBe("espnow");
      expect(resolved1?.latencyMs).toBe(2500);
      expect(sent).toContainEqual({ type: "question_clear", qid: 1 });
      expect((await wait1).answerText).toBe("Ship It");

      // Second answer on same qid is ignored (first answer wins!)
      const dup = qm.resolveQuestion(
        1,
        { index: 1, cancelled: false, mac: "AA:BB:CC:DD:00:02", via: "lora" },
        store,
        (c) => sent.push(c),
      );
      expect(dup).toBeNull();

      // 2. Cancel support
      const { question: q2, waitForResolution: wait2 } = qm.askQuestion(
        { prompt: "Run migration?", target: "super", timeoutMs: 30000 },
        store,
        (c) => sent.push(c),
      );
      expect(q2.superOnly).toBe(true);
      expect(qm.getActiveQuestionForBoard("AA:BB:CC:DD:00:02")).toBeUndefined();
      qm.resolveQuestion(
        q2.id,
        { cancelled: true, mac: "90:70:69:83:77:A8", via: "lora" },
        store,
        (c) => sent.push(c),
      );
      expect((await wait2).status).toBe("cancelled");

      // 3. Timeout expiry
      const qmFast = new QuestionManager(() => Date.now(), 50);
      try {
        const { question: q3, waitForResolution: wait3 } = qmFast.askQuestion(
          { prompt: "Quick?", timeoutMs: 50 },
          store,
          (c) => sent.push(c),
        );
        const expired = await wait3;
        expect(expired.id).toBe(q3.id);
        expect(expired.status).toBe("expired");
        expect(sent).toContainEqual({ type: "question_clear", qid: q3.id });
      } finally {
        qmFast.dispose();
      }
    } finally {
      qm.dispose();
    }
  });

  it("serves REST API (/api/questions, wait:true, HUD answer, remote board & remote event) end-to-end", async () => {
    const dir = makeTempDir();
    const sent: DaemonCommand[] = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    let emitToServer: ((msg: ConductorMessage) => void) | null = null;
    const origOnMsg = transport.onMessage.bind(transport);
    transport.onMessage = (cb) => {
      emitToServer = cb;
      return origOnMsg(cb);
    };
    const origSend = transport.send.bind(transport);
    transport.send = (c: DaemonCommand) => {
      sent.push(c);
      origSend(c);
    };

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      configPath: join(dir, "network.json"),
      mcpClientsPath: join(dir, "mcp-clients.json"),
    });
    const { url } = await server.start();

    // 1. Async POST /api/questions -> 201 Created + exposed on GET /api/remote/board & GET /api/remote/sync
    const createRes = await fetch(`${url}/api/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Deploy v2.4?",
        options: ["Ship", "Dry-Run", "Skip"],
        target: "all",
        timeoutMs: 30000,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      ok: boolean;
      question: { id: number; status: string; wireOptions: string };
    };
    expect(created.ok).toBe(true);
    expect(created.question.status).toBe("pending");
    expect(created.question.wireOptions).toBe("Ship|Dry-Run|Skip");

    // Remote Wi-Fi C3 polls GET /api/remote/board -> sees qid, qPrompt, qOptions, qMs!
    const boardSync = (await (
      await fetch(`${url}/api/remote/board?mac=AA:BB:CC:DD:EE:19&slot=5&mood=idle&rssi=-55&uptime=9000`)
    ).json()) as { qid: number; qPrompt: string; qOptions: string; qMs: number };
    expect(boardSync.qid).toBe(created.question.id);
    expect(boardSync.qPrompt).toBe("Deploy v2.4?");
    expect(boardSync.qOptions).toBe("Ship|Dry-Run|Skip");
    expect(boardSync.qMs).toBeGreaterThan(1000);

    // Remote Heltec polls GET /api/remote/sync -> sees activeQuestion!
    const remoteSync = (await (await fetch(`${url}/api/remote/sync`)).json()) as {
      activeQuestion: { id: number; wirePrompt: string; wireOptions: string } | null;
    };
    expect(remoteSync.activeQuestion).toMatchObject({
      id: created.question.id,
      wirePrompt: "Deploy v2.4?",
      wireOptions: "Ship|Dry-Run|Skip",
    });

    // HUD answers via POST /api/questions/:id/answer -> 200 OK; second answer -> 409 Conflict
    const hudAns = await fetch(`${url}/api/questions/${created.question.id}/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ index: 1 }),
    });
    expect(hudAns.status).toBe(200);
    expect(await hudAns.json()).toMatchObject({
      ok: true,
      question: {
        id: created.question.id,
        status: "answered",
        answerIndex: 1,
        answerText: "Dry-Run",
        answeredVia: "hud",
      },
    });
    const conflictRes = await fetch(`${url}/api/questions/${created.question.id}/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ index: 0 }),
    });
    expect(conflictRes.status).toBe(409);

    // After resolution, GET /api/remote/board returns zeroed qid/qPrompt/qOptions/qMs
    const boardAfter = (await (
      await fetch(`${url}/api/remote/board?mac=AA:BB:CC:DD:EE:19&slot=5&mood=idle&rssi=-55&uptime=9100`)
    ).json()) as { qid: number; qPrompt: string; qOptions: string; qMs: number };
    expect(boardAfter).toMatchObject({ qid: 0, qPrompt: "", qOptions: "", qMs: 0 });

    // 2. Blocking POST /api/questions { wait: true } resolved by simulated ESP-NOW question_answer
    const waitPromise = fetch(`${url}/api/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Approve PR?",
        options: ["Yes", "No"],
        wait: true,
        timeoutMs: 15000,
      }),
    });
    await new Promise((r) => setTimeout(r, 40));
    const activeList = (await (await fetch(`${url}/api/questions`)).json()) as {
      activeQuestion: { id: number } | null;
    };
    expect(activeList.activeQuestion).not.toBeNull();
    const waitQid = activeList.activeQuestion!.id;
    emitToServer!({
      type: "question_answer",
      mac: "B8:F8:62:38:61:64",
      qid: waitQid,
      index: 0,
      option: "Yes",
      cancelled: false,
      via: "espnow",
      rssi: -49,
    });
    const waitRes = await waitPromise;
    expect(waitRes.status).toBe(200);
    expect(await waitRes.json()).toMatchObject({
      ok: true,
      question: { id: waitQid, status: "answered", answerText: "Yes", answeredVia: "espnow" },
    });

    // 3. POST /api/remote/event accepts question_answer over Wi-Fi/Tailscale!
    const q3Res = await fetch(`${url}/api/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Reboot?", options: ["Now", "Later"] }),
    });
    const q3 = ((await q3Res.json()) as { question: { id: number } }).question;
    const remEv = await fetch(`${url}/api/remote/event`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "question_answer",
        mac: "AA:BB:CC:DD:EE:19",
        qid: q3.id,
        index: 1,
        option: "Later",
        cancelled: false,
        via: "wifi",
      }),
    });
    expect(remEv.status).toBe(200);
    const q3Check = (await (await fetch(`${url}/api/questions/${q3.id}`)).json()) as {
      question: { status: string; answerText: string; answeredVia: string };
    };
    expect(q3Check.question).toMatchObject({
      status: "answered",
      answerText: "Later",
      answeredVia: "wifi",
    });
  });

  it("round-trips MCP swarm_ask_question (waitForAnswer:true resolved by hardware), swarm_get_question_status, and swarm://questions", async () => {
    const dir = makeTempDir();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    let emitToServer: ((msg: ConductorMessage) => void) | null = null;
    const origOnMsg = transport.onMessage.bind(transport);
    transport.onMessage = (cb) => {
      emitToServer = cb;
      return origOnMsg(cb);
    };

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      configPath: join(dir, "network.json"),
      mcpClientsPath: join(dir, "mcp-clients.json"),
    });
    const { url } = await server.start();

    const client = new Client({ name: "vitest-q-mcp", version: "1.0.0" });
    const clientTransport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`));
    await client.connect(clientTransport);

    try {
      const askPromise = client.callTool({
        name: "swarm_ask_question",
        arguments: {
          prompt: "Push release?",
          options: ["Ship", "Hold"],
          target: "all",
          timeoutMs: 15000,
        },
      });

      await new Promise((r) => setTimeout(r, 50));
      const statusBefore = await client.callTool({
        name: "swarm_get_question_status",
        arguments: {},
      });
      const activeQ = (statusBefore.structuredContent as { activeQuestion: { id: number } | null })
        .activeQuestion;
      expect(activeQ).not.toBeNull();

      emitToServer!({
        type: "question_answer",
        mac: "90:70:69:83:77:A8",
        qid: activeQ!.id,
        index: 0,
        option: "Ship",
        cancelled: false,
        via: "lora",
        rssi: -43,
        snr: 10.2,
      });

      const askResult = await askPromise;
      expect(askResult.structuredContent).toMatchObject({
        ok: true,
        question: {
          id: activeQ!.id,
          status: "answered",
          answerIndex: 0,
          answerText: "Ship",
          answeredVia: "lora",
        },
      });

      const resRead = await client.readResource({ uri: "swarm://questions" });
      const resJson = JSON.parse((resRead.contents[0] as { text: string }).text) as {
        questions: Array<{ id: number; answerText: string }>;
      };
      expect(resJson.questions.some((q) => q.id === activeQ!.id && q.answerText === "Ship")).toBe(
        true,
      );
    } finally {
      await client.close();
    }
  });

  it("targets specific Super-Node MAC without broadcasting and matches 16-bit LoRa qid across 65536 wrap", () => {
    const store = new SwarmStore(() => 10_000);
    store.onSuperSeen({
      type: "super_seen",
      mac: "90:70:69:83:77:A8",
      role: "super_satellite",
      rssi: -45,
      snr: 9.5,
      battPct: 85,
      battMv: 4000,
      sessions: 1,
      uptime: 5000,
    });
    const sent: DaemonCommand[] = [];
    // Start near 65535 so next allocation crosses 65536 (must skip 65536 where id & 0xFFFF === 0!)
    const qm = new QuestionManager(() => 10_000, 5000, 65535);
    try {
      const { question: q1 } = qm.askQuestion(
        { prompt: "Pocket only?", options: ["Yes", "No"], target: "90:70:69:83:77:A8" },
        store,
        (c) => sent.push(c),
      );
      expect(q1.id).toBe(65535);
      expect(q1.superOnly).toBe(true);
      expect(q1.targetMacs).toEqual(["90:70:69:83:77:A8"]);
      expect(sent).toContainEqual({
        type: "question_ask",
        mac: "90:70:69:83:77:A8",
        qid: 65535,
        prompt: "Pocket only?",
        options: "Yes|No",
        timeoutMs: 60000,
        superOnly: true,
      });

      // Next ID must skip 65536 (0x10000) and allocate 65537 (low 16 bits = 1)
      const { question: q2 } = qm.askQuestion(
        { prompt: "Wrap test?", options: ["Go", "Stop"], target: "all" },
        store,
        (c) => sent.push(c),
      );
      expect(q2.id).toBe(65537);
      expect(q2.id & 0xffff).toBe(1);

      // LoRa 16-bit truncated qid=1 resolves q2 (id=65537)!
      const resolved = qm.resolveQuestion(
        1,
        { index: 0, cancelled: false, mac: "90:70:69:83:77:A8", via: "lora" },
        store,
        (c) => sent.push(c),
      );
      expect(resolved).toMatchObject({ id: 65537, status: "answered", answerText: "Go", answeredVia: "lora" });
    } finally {
      qm.dispose();
    }
  });
});
