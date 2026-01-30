#!/usr/bin/env node

/**
 * MCP Server for CodeWave
 * Exposes commit evaluation functionality to AI clients (Claude Desktop, etc.)
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  InitializeRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { getAllTools } from './tools/tool-registry';
import { getToolHandler } from './tools/handlers';
import { ToolContext } from './types';

/**
 * Simple logger for MCP server
 */
const logger = {
  info: (message: string) => console.error(`[INFO] ${message}`),
  error: (message: string, error?: unknown) =>
    console.error(`[ERROR] ${message}`, error || ''),
  warn: (message: string) => console.error(`[WARN] ${message}`),
};

/**
 * Create MCP Server instance
 */
const server = new Server(
  {
    name: 'codewave-mcp-server',
    version: '0.1.11',
  },
  {
    capabilities: {
      tools: {},
    },
  },
);

/**
 * Handle initialize request
 */
server.setRequestHandler(InitializeRequestSchema, async () => {
  logger.info('Initialize request received');
  return {
    protocolVersion: '2025-06-18',
    capabilities: {
      tools: {},
    },
    serverInfo: {
      name: 'codewave-mcp-server',
      version: '0.1.11',
    },
  };
});

/**
 * List available tools
 */
server.setRequestHandler(ListToolsRequestSchema, async () => {
  logger.info('ListTools request received');
  return {
    tools: getAllTools(),
  };
});

/**
 * Handle tool calls
 * Routes to appropriate handler with context
 */
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;
  const projectPath = process.cwd();

  logger.info(`CallTool request received: ${name}`);

  try {
    // Get the handler for this tool
    const handler = getToolHandler(name);
    if (!handler) {
      return {
        content: [
          {
            type: 'text',
            text: `Unknown tool: ${name}`,
          },
        ],
        isError: true,
      };
    }

    // Create context for handler
    const context: ToolContext = {
      projectPath,
      config: null,
      logger,
    };

    // Call handler with context
    const result = await handler(args, context);

    return {
      content: result.content,
      isError: result.isError,
    };
  } catch (error) {
    logger.error(`Tool ${name} failed`, error);

    return {
      content: [
        {
          type: 'text',
          text: `Error: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
      isError: true,
    };
  }
});

/**
 * Start the MCP server on stdio transport
 */
export async function startServer(): Promise<void> {
  const transport = new StdioServerTransport();
  logger.info('CodeWave MCP Server starting...');
  await server.connect(transport);
  // Note: connect() never returns - server runs indefinitely
}

// Note: Server is started via cli/mcp-server.ts entry point
