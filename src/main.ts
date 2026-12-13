import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { DEFAULT_API_BASE } from "./constants.js";
import { createServer } from "./server.js";
import { VERSION } from "./version.js";

// stdout carries the protocol, so every log line goes to stderr.
const log = (message: string) => {
  console.error(`rfj-mcp: ${message}`);
};

export async function main(): Promise<void> {
  const apiBase = process.env.RFJ_API_BASE || DEFAULT_API_BASE;
  const server = createServer({ apiBase, log });
  await server.connect(new StdioServerTransport());
  log(`v${VERSION} ready`);
}
