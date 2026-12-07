#!/usr/bin/env node
// Starts the MCP server (stdio) through tsx, so no build step is needed.
import { tsImport } from 'tsx/esm/api';

await tsImport('../src/server.ts', import.meta.url);
