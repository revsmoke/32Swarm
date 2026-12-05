import type { DaemonCommand, SwarmMood } from "./protocol.js";
import type { SwarmStore } from "./store.js";

interface DemoAgentFrame {
  label: string;
  mood: SwarmMood;
  subtext: string;
}

const DEMO_SCENES: readonly DemoAgentFrame[][] = [
  [
    { label: "Architect", mood: "thinking", subtext: "Drafting spec" },
    { label: "Coder", mood: "idle", subtext: "Standing by" },
    { label: "TestRunner", mood: "idle", subtext: "Waiting" },
    { label: "Reviewer", mood: "idle", subtext: "Queued" },
  ],
  [
    { label: "Architect", mood: "done", subtext: "Spec locked" },
    { label: "Coder", mood: "coding", subtext: "Writing store.ts" },
    { label: "TestRunner", mood: "thinking", subtext: "Planning tests" },
    { label: "Reviewer", mood: "idle", subtext: "Watching PR" },
  ],
  [
    { label: "Architect", mood: "idle", subtext: "Monitoring" },
    { label: "Coder", mood: "coding", subtext: "Wiring WebSocket" },
    { label: "TestRunner", mood: "coding", subtext: "Running vitest" },
    { label: "Reviewer", mood: "thinking", subtext: "Reading diff" },
  ],
  [
    { label: "Architect", mood: "thinking", subtext: "Checking edge" },
    { label: "Coder", mood: "done", subtext: "Build green" },
    { label: "TestRunner", mood: "error", subtext: "1 spec failed" },
    { label: "Reviewer", mood: "thinking", subtext: "Inspecting log" },
  ],
  [
    { label: "Architect", mood: "idle", subtext: "Approved plan" },
    { label: "Coder", mood: "coding", subtext: "Patching retry" },
    { label: "TestRunner", mood: "coding", subtext: "Re-running suite" },
    { label: "Reviewer", mood: "needs_input", subtext: "Approve patch?" },
  ],
  [
    { label: "Architect", mood: "done", subtext: "Shipped!" },
    { label: "Coder", mood: "done", subtext: "PR merged" },
    { label: "TestRunner", mood: "done", subtext: "All 42 green" },
    { label: "Reviewer", mood: "done", subtext: "LGTM!" },
  ],
  [
    { label: "Architect", mood: "idle", subtext: "Swarm synced" },
    { label: "Coder", mood: "idle", subtext: "Swarm synced" },
    { label: "TestRunner", mood: "idle", subtext: "Swarm synced" },
    { label: "Reviewer", mood: "idle", subtext: "Swarm synced" },
  ],
];

export class SwarmDemoController {
  private readonly store: SwarmStore;
  private readonly sendCommand: (cmd: DaemonCommand) => void;
  private readonly intervalMs: number;
  private readonly onRunningChange?: (running: boolean) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stepIndex = 0;

  constructor(
    store: SwarmStore,
    sendCommand: (cmd: DaemonCommand) => void,
    intervalMs = 3500,
    onRunningChange?: (running: boolean) => void,
  ) {
    this.store = store;
    this.sendCommand = sendCommand;
    this.intervalMs = intervalMs;
    this.onRunningChange = onRunningChange;
  }

  isRunning(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer !== null) return;
    this.stepIndex = 0;
    this.applyScene();
    this.timer = setInterval(() => {
      this.applyScene();
    }, this.intervalMs);
    this.onRunningChange?.(true);
  }

  stop(): void {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
    this.onRunningChange?.(false);
  }

  private applyScene(): void {
    const scene = DEMO_SCENES[this.stepIndex % DEMO_SCENES.length];
    this.stepIndex++;
    if (!scene) return;

    const boards = this.store.getBoards().filter((b) => b.online);
    const targets = boards.length > 0 ? boards : this.store.getBoards();

    for (let i = 0; i < targets.length; i++) {
      const board = targets[i];
      const frame = scene[i % scene.length];
      if (!board || !frame) continue;

      const updated = this.store.setBoardState(board.mac, {
        mood: frame.mood,
        label: frame.label,
        subtext: frame.subtext,
      });
      if (updated) {
        this.sendCommand(updated.command);
      }
    }
  }
}
