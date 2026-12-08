# Companion Daemon Package Install Log

- **Date:** 2026-12-04
- **Location:** `./companion`
- **Runtime:** Node.js `v26.14.0` / npm `12.2.3` (`darwin-arm64`)
- **Command:** `npm install --prefix companion`

## Installed Packages

### Dependencies
| Package | Installed Version | Purpose |
| :--- | :--- | :--- |
| `@modelcontextprotocol/sdk` | `1.32.2` | Official MCP TypeScript SDK (Streamable HTTP server/client + stdio server/client) |
| `serialport` | `13.0.0` | USB Serial communication with Conductor ESP32-C3 / Heltec V4.3 at 115200 baud |
| `ws` | `8.23.1` | WebSocket server (`/ws`) for real-time Web HUD state/event updates |
| `zod` | `3.25.76` | Runtime schema validation for MCP tool inputs, outputs, and prompts |

### DevDependencies
| Package | Installed Version | Purpose |
| :--- | :--- | :--- |
| `@types/node` | `22.20.7` | TypeScript definitions for Node.js built-ins |
| `@types/ws` | `8.18.2` | TypeScript definitions for `ws` |
| `tsx` | `4.23.15` | TypeScript ESM execution (`dev`, `start`, `mock` scripts) |
| `typescript` | `5.9.3` | Static typechecking (`tsc --noEmit`) |
| `vitest` | `3.2.7` | Unit & integration test runner |

## Undo / Uninstall

```bash
rm -rf companion/node_modules companion/package-lock.json
```
