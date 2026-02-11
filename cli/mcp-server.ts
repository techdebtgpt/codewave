#!/usr/bin/env node

/**
 * CLI Entry Point for CodeWave MCP Server
 *
 * Usage:
 *   npx codewave-mcp
 *   node dist/cli/mcp-server.js
 */

import { startServer } from '../src/mcp-server/index';
import { LoggerService } from '../src/common/logger';
import { SilentTransport } from '../src/common/logger/transports/silent.transport';

// Suppress LoggerService output in MCP mode — stdout must stay clean for JSON-RPC
LoggerService.setTransport(new SilentTransport());

// Start the MCP server
startServer().catch((error) => {
  console.error('Failed to start CodeWave MCP server:', error);
  process.exit(1);
});
