#!/usr/bin/env node
import { MIN_NODE_MAJOR } from "./constants.js";

const major = Number(process.versions.node.split(".")[0]);
if (major < MIN_NODE_MAJOR) {
  console.error(
    `Remote First Jobs MCP server needs Node.js ${String(MIN_NODE_MAJOR)} or later; this is Node.js ${process.versions.node}. Install a newer Node.js from https://nodejs.org and restart your app.`,
  );
  process.exit(1);
}

const { main } = await import("./main.js");
await main();
