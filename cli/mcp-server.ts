#!/usr/bin/env node

/**
 * CLI Entry Point for CodeWave MCP Server
 *
 * Usage:
 *   npx codewave-mcp
 *   node dist/cli/mcp-server.js
 */

import { startServer } from '../src/mcp-server/index';

// Start the MCP server
startServer().catch((error) => {
  console.error('Failed to start CodeWave MCP server:', error);
  process.exit(1);
});
