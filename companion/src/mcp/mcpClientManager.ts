import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { sanitizeAscii } from "../protocol.js";

export type McpClientTransportKind = "streamable-http" | "stdio";

export interface StoredMcpServerConfig {
  id: string;
  name: string;
  transport: McpClientTransportKind;
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  createdMs: number;
}

export interface AddMcpServerInput {
  name: string;
  transport: McpClientTransportKind;
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface DiscoveredTool {
  name: string;
  title?: string;
  description?: string;
}

export interface DiscoveredResource {
  uri: string;
  name: string;
  mimeType?: string;
}

export interface DiscoveredPrompt {
  name: string;
  description?: string;
}

export interface PublicMcpServer {
  id: string;
  name: string;
  transport: McpClientTransportKind;
  url?: string;
  hasHeaders: boolean;
  headerKeys: string[];
  command?: string;
  args?: string[];
  hasEnv: boolean;
  envKeys: string[];
  connected: boolean;
  lastError?: string;
  tools: DiscoveredTool[];
  resources: DiscoveredResource[];
  prompts: DiscoveredPrompt[];
}

interface ActiveConnection {
  client: Client;
  transport: StreamableHTTPClientTransport | StdioClientTransport;
  tools: DiscoveredTool[];
  resources: DiscoveredResource[];
  prompts: DiscoveredPrompt[];
  lastError?: string;
}

const VALID_CMD_RE = /^[A-Za-z0-9._/@~+-]+$/;

function sanitizeRecord(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim().slice(0, 64);
    if (!key || typeof v !== "string") continue;
    out[key] = v.slice(0, 512);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function extractConciseMcpText(result: unknown): string {
  if (!result || typeof result !== "object") return String(result ?? "");
  const obj = result as Record<string, unknown>;
  if (Array.isArray(obj.content)) {
    const texts = obj.content
      .map((item) => {
        if (item && typeof item === "object" && typeof (item as Record<string, unknown>).text === "string") {
          return String((item as Record<string, unknown>).text).trim();
        }
        return "";
      })
      .filter(Boolean);
    if (texts.length > 0) return texts.join(" ").replace(/\s+/g, " ").slice(0, 60);
  }
  if (Array.isArray(obj.contents)) {
    const texts = obj.contents
      .map((item) =>
        item && typeof item === "object" && typeof (item as Record<string, unknown>).text === "string"
          ? String((item as Record<string, unknown>).text).trim()
          : "",
      )
      .filter(Boolean);
    if (texts.length > 0) return texts.join(" ").replace(/\s+/g, " ").slice(0, 60);
  }
  return JSON.stringify(result).replace(/\s+/g, " ").slice(0, 60);
}

export class McpClientManager {
  private readonly storePath: string;
  private readonly configs = new Map<string, StoredMcpServerConfig>();
  private readonly active = new Map<string, ActiveConnection>();
  private readonly errors = new Map<string, string>();

  constructor(storePath?: string) {
    this.storePath =
      storePath ??
      process.env.SWARM_MCP_CLIENTS_PATH ??
      join(homedir(), ".config", "swarm-faces", "mcp-clients.json");
    this.load();
  }

  private load(): void {
    if (!existsSync(this.storePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.storePath, "utf8")) as unknown;
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const c = item as StoredMcpServerConfig;
        if (typeof c.id === "string" && typeof c.name === "string") {
          this.configs.set(c.id, c);
        }
      }
    } catch {
      // Ignore malformed file
    }
  }

  private persist(): void {
    const dir = dirname(this.storePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(dir, 0o700);
    } catch {
      // Best effort
    }
    const list = Array.from(this.configs.values());
    writeFileSync(this.storePath, `${JSON.stringify(list, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      chmodSync(this.storePath, 0o600);
    } catch {
      // Best effort
    }
  }

  toPublicServer(cfg: StoredMcpServerConfig): PublicMcpServer {
    const conn = this.active.get(cfg.id);
    const err = this.errors.get(cfg.id);
    return {
      id: cfg.id,
      name: cfg.name,
      transport: cfg.transport,
      ...(cfg.url ? { url: cfg.url } : {}),
      hasHeaders: Boolean(cfg.headers && Object.keys(cfg.headers).length > 0),
      headerKeys: cfg.headers ? Object.keys(cfg.headers) : [],
      ...(cfg.command ? { command: cfg.command } : {}),
      ...(cfg.args ? { args: cfg.args } : {}),
      hasEnv: Boolean(cfg.env && Object.keys(cfg.env).length > 0),
      envKeys: cfg.env ? Object.keys(cfg.env) : [],
      connected: Boolean(conn),
      ...(err ? { lastError: err } : {}),
      tools: conn ? conn.tools : [],
      resources: conn ? conn.resources : [],
      prompts: conn ? conn.prompts : [],
    };
  }

  listServers(): PublicMcpServer[] {
    return Array.from(this.configs.values()).map((c) => this.toPublicServer(c));
  }

  addServer(input: AddMcpServerInput): PublicMcpServer {
    const name = sanitizeAscii(input.name.trim(), 48);
    if (!name) throw new Error("Server 'name' is required");

    if (input.transport !== "streamable-http" && input.transport !== "stdio") {
      throw new Error("Transport must be 'streamable-http' or 'stdio'");
    }

    const id = `mcp-${randomBytes(4).toString("hex")}`;
    const cfg: StoredMcpServerConfig = {
      id,
      name,
      transport: input.transport,
      createdMs: Date.now(),
    };

    if (input.transport === "streamable-http") {
      const urlStr = (input.url ?? "").trim();
      let parsed: URL;
      try {
        parsed = new URL(urlStr);
      } catch {
        throw new Error("Valid http:// or https:// 'url' is required");
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("URL must use http: or https: protocol");
      }
      cfg.url = parsed.toString();
      const headers = sanitizeRecord(input.headers);
      if (headers) cfg.headers = headers;
    } else {
      const cmd = (input.command ?? "").trim();
      if (!cmd || !VALID_CMD_RE.test(cmd)) {
        throw new Error("Valid executable 'command' (no shell metacharacters) is required");
      }
      cfg.command = cmd;
      cfg.args = Array.isArray(input.args)
        ? input.args.filter((a): a is string => typeof a === "string").slice(0, 32)
        : [];
      const env = sanitizeRecord(input.env);
      if (env) cfg.env = env;
    }

    this.configs.set(id, cfg);
    this.persist();
    return this.toPublicServer(cfg);
  }

  async removeServer(id: string): Promise<boolean> {
    if (!this.configs.has(id)) return false;
    await this.disconnect(id);
    this.configs.delete(id);
    this.errors.delete(id);
    this.persist();
    return true;
  }

  async connect(id: string): Promise<PublicMcpServer> {
    const cfg = this.configs.get(id);
    if (!cfg) throw new Error("MCP server not found");
    if (this.active.has(id)) await this.disconnect(id);

    const client = new Client({ name: "32swarm-companion-client", version: "1.0.0" });
    let transport: StreamableHTTPClientTransport | StdioClientTransport;

    if (cfg.transport === "streamable-http") {
      transport = new StreamableHTTPClientTransport(new URL(cfg.url!), {
        ...(cfg.headers ? { requestInit: { headers: cfg.headers } } : {}),
      });
    } else {
      const mergedEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (typeof v === "string") mergedEnv[k] = v;
      }
      if (cfg.env) Object.assign(mergedEnv, cfg.env);
      transport = new StdioClientTransport({
        command: cfg.command!,
        args: cfg.args ?? [],
        env: mergedEnv,
      });
    }

    try {
      await client.connect(transport);
      const [toolsRes, resourcesRes, promptsRes] = await Promise.all([
        client.listTools().catch(() => ({ tools: [] })),
        client.listResources().catch(() => ({ resources: [] })),
        client.listPrompts().catch(() => ({ prompts: [] })),
      ]);

      const conn: ActiveConnection = {
        client,
        transport,
        tools: (toolsRes.tools ?? []).map((t) => ({
          name: t.name,
          ...(t.title ? { title: t.title } : {}),
          ...(t.description ? { description: t.description } : {}),
        })),
        resources: (resourcesRes.resources ?? []).map((r) => ({
          uri: r.uri,
          name: r.name,
          ...(r.mimeType ? { mimeType: r.mimeType } : {}),
        })),
        prompts: (promptsRes.prompts ?? []).map((p) => ({
          name: p.name,
          ...(p.description ? { description: p.description } : {}),
        })),
      };

      this.active.set(id, conn);
      this.errors.delete(id);
      return this.toPublicServer(cfg);
    } catch (err) {
      await client.close().catch(() => {});
      const msg = err instanceof Error ? err.message : "Connection failed";
      this.errors.set(id, msg);
      throw new Error(msg);
    }
  }

  async disconnect(id: string): Promise<PublicMcpServer | null> {
    const cfg = this.configs.get(id);
    const conn = this.active.get(id);
    if (conn) {
      this.active.delete(id);
      await conn.client.close().catch(() => {});
    }
    return cfg ? this.toPublicServer(cfg) : null;
  }

  async callTool(id: string, name: string, args: Record<string, unknown> = {}) {
    const conn = this.active.get(id);
    if (!conn) throw new Error("MCP server is not connected");
    return await conn.client.callTool({ name, arguments: args });
  }

  async readResource(id: string, uri: string) {
    const conn = this.active.get(id);
    if (!conn) throw new Error("MCP server is not connected");
    return await conn.client.readResource({ uri });
  }

  async closeAll(): Promise<void> {
    const ids = Array.from(this.active.keys());
    await Promise.all(ids.map((id) => this.disconnect(id)));
  }
}
