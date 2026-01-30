/**
 * Type definitions for MCP Server
 */

import { AppConfig } from '../config/config.interface';

/**
 * Tool response structure for MCP
 */
export interface ToolResponse {
  content: Array<{
    type: 'text' | 'image' | 'resource';
    text?: string;
    data?: string;
    mimeType?: string;
  }>;
  isError?: boolean;
}

/**
 * Context passed to all tool handlers
 */
export interface ToolContext {
  projectPath: string;
  config: AppConfig | null;
  logger: {
    info: (message: string) => void;
    error: (message: string, error?: unknown) => void;
    warn: (message: string) => void;
  };
}

/**
 * Tool handler function signature with context
 */
export type ContextualToolHandler = (
  args: Record<string, unknown>,
  context: ToolContext,
) => Promise<ToolResponse>;

/**
 * Tool definition with JSON schema
 */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}
