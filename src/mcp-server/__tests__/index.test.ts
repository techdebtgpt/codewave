/**
 * Tests for MCP Server initialization (index.ts)
 *
 * Tests the MCP server setup, request handlers, and error handling.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ============================================================================
// Mock Setup - Must be before imports
// ============================================================================

// Store registered handlers so we can test them
const registeredHandlers: Map<unknown, (request: unknown) => Promise<unknown>> = new Map();

const mockServer = {
  setRequestHandler: vi.fn((schema: unknown, handler: (request: unknown) => Promise<unknown>) => {
    registeredHandlers.set(schema, handler);
  }),
  connect: vi.fn().mockResolvedValue(undefined),
};

const mockStdioTransport = {};

vi.mock('@modelcontextprotocol/sdk/server/index.js', () => ({
  Server: class {
    constructor() {
      return mockServer;
    }
  },
}));

vi.mock('@modelcontextprotocol/sdk/server/stdio.js', () => ({
  StdioServerTransport: class {
    constructor() {
      return mockStdioTransport;
    }
  },
}));

// Mock tool registry and handlers
const mockGetAllTools = vi.fn();
const mockGetToolHandler = vi.fn();

vi.mock('../tools/tool-registry', () => ({
  getAllTools: mockGetAllTools,
}));

vi.mock('../tools/handlers', () => ({
  getToolHandler: mockGetToolHandler,
}));

// Import after mocks
import {
  CallToolRequestSchema,
  InitializeRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

// ============================================================================
// Test Setup
// ============================================================================

describe('MCP Server (index.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registeredHandlers.clear();

    // Re-import the module to trigger handler registration
    vi.resetModules();
  });

  afterEach(() => {
    vi.resetModules();
  });

  // Helper to load the server module and get handlers
  async function loadServerAndGetHandlers() {
    // Import the module (this triggers handler registration)
    await import('../index.js');

    return {
      initializeHandler: registeredHandlers.get(InitializeRequestSchema),
      listToolsHandler: registeredHandlers.get(ListToolsRequestSchema),
      callToolHandler: registeredHandlers.get(CallToolRequestSchema),
    };
  }

  // ============================================================================
  // Server Initialization Tests
  // ============================================================================

  describe('Server Setup', () => {
    it('should register all three request handlers', async () => {
      // Act
      await loadServerAndGetHandlers();

      // Assert
      expect(mockServer.setRequestHandler).toHaveBeenCalledTimes(3);
      expect(registeredHandlers.has(InitializeRequestSchema)).toBe(true);
      expect(registeredHandlers.has(ListToolsRequestSchema)).toBe(true);
      expect(registeredHandlers.has(CallToolRequestSchema)).toBe(true);
    });
  });

  // ============================================================================
  // Initialize Handler Tests
  // ============================================================================

  describe('InitializeRequestSchema Handler', () => {
    it('should return protocol version and server info', async () => {
      // Arrange
      const { initializeHandler } = await loadServerAndGetHandlers();

      // Act
      const result = await initializeHandler!({});

      // Assert
      expect(result).toEqual({
        protocolVersion: '2025-06-18',
        capabilities: {
          tools: {},
        },
        serverInfo: {
          name: 'codewave-mcp-server',
          version: '0.1.11',
        },
      });
    });
  });

  // ============================================================================
  // ListTools Handler Tests
  // ============================================================================

  describe('ListToolsRequestSchema Handler', () => {
    it('should return all tools from registry', async () => {
      // Arrange
      const mockTools = [
        { name: 'evaluate_commit', description: 'Evaluate a commit' },
        { name: 'check_config', description: 'Check config' },
      ];
      mockGetAllTools.mockReturnValue(mockTools);
      const { listToolsHandler } = await loadServerAndGetHandlers();

      // Act
      const result = await listToolsHandler!({});

      // Assert
      expect(mockGetAllTools).toHaveBeenCalled();
      expect(result).toEqual({ tools: mockTools });
    });

    it('should return empty array when no tools registered', async () => {
      // Arrange
      mockGetAllTools.mockReturnValue([]);
      const { listToolsHandler } = await loadServerAndGetHandlers();

      // Act
      const result = await listToolsHandler!({});

      // Assert
      expect(result).toEqual({ tools: [] });
    });
  });

  // ============================================================================
  // CallTool Handler Tests
  // ============================================================================

  describe('CallToolRequestSchema Handler', () => {
    it('should call the correct handler for a known tool', async () => {
      // Arrange
      const mockHandler = vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: '{"success": true}' }],
      });
      mockGetToolHandler.mockReturnValue(mockHandler);
      const { callToolHandler } = await loadServerAndGetHandlers();

      // Act
      const result = await callToolHandler!({
        params: {
          name: 'evaluate_commit',
          arguments: { commit_hash: 'abc123' },
        },
      });

      // Assert
      expect(mockGetToolHandler).toHaveBeenCalledWith('evaluate_commit');
      expect(mockHandler).toHaveBeenCalledWith(
        { commit_hash: 'abc123' },
        expect.objectContaining({
          projectPath: expect.any(String),
          config: null,
          logger: expect.any(Object),
        })
      );
      expect(result).toEqual({
        content: [{ type: 'text', text: '{"success": true}' }],
        isError: undefined,
      });
    });

    it('should return error for unknown tool', async () => {
      // Arrange
      mockGetToolHandler.mockReturnValue(undefined);
      const { callToolHandler } = await loadServerAndGetHandlers();

      // Act
      const result = await callToolHandler!({
        params: {
          name: 'unknown_tool',
          arguments: {},
        },
      });

      // Assert
      expect(result).toEqual({
        content: [{ type: 'text', text: 'Unknown tool: unknown_tool' }],
        isError: true,
      });
    });

    it('should handle handler errors gracefully', async () => {
      // Arrange
      const mockHandler = vi.fn().mockRejectedValue(new Error('Handler failed'));
      mockGetToolHandler.mockReturnValue(mockHandler);
      const { callToolHandler } = await loadServerAndGetHandlers();

      // Act
      const result = await callToolHandler!({
        params: {
          name: 'evaluate_commit',
          arguments: {},
        },
      });

      // Assert
      expect(result).toEqual({
        content: [{ type: 'text', text: 'Error: Handler failed' }],
        isError: true,
      });
    });

    it('should handle non-Error exceptions gracefully', async () => {
      // Arrange
      const mockHandler = vi.fn().mockRejectedValue('String error');
      mockGetToolHandler.mockReturnValue(mockHandler);
      const { callToolHandler } = await loadServerAndGetHandlers();

      // Act
      const result = await callToolHandler!({
        params: {
          name: 'evaluate_commit',
          arguments: {},
        },
      });

      // Assert
      expect(result).toEqual({
        content: [{ type: 'text', text: 'Error: String error' }],
        isError: true,
      });
    });

    it('should pass isError from handler result', async () => {
      // Arrange
      const mockHandler = vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: 'Validation error' }],
        isError: true,
      });
      mockGetToolHandler.mockReturnValue(mockHandler);
      const { callToolHandler } = await loadServerAndGetHandlers();

      // Act
      const result = await callToolHandler!({
        params: {
          name: 'evaluate_commit',
          arguments: {},
        },
      });

      // Assert
      expect(result).toEqual({
        content: [{ type: 'text', text: 'Validation error' }],
        isError: true,
      });
    });

    it('should use empty object when arguments not provided', async () => {
      // Arrange
      const mockHandler = vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: 'OK' }],
      });
      mockGetToolHandler.mockReturnValue(mockHandler);
      const { callToolHandler } = await loadServerAndGetHandlers();

      // Act
      await callToolHandler!({
        params: {
          name: 'check_config',
          // No arguments provided
        },
      });

      // Assert
      expect(mockHandler).toHaveBeenCalledWith(
        {},
        expect.any(Object)
      );
    });

    it('should provide correct context to handler', async () => {
      // Arrange
      const mockHandler = vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: 'OK' }],
      });
      mockGetToolHandler.mockReturnValue(mockHandler);
      const { callToolHandler } = await loadServerAndGetHandlers();

      // Act
      await callToolHandler!({
        params: {
          name: 'evaluate_commit',
          arguments: {},
        },
      });

      // Assert
      const context = mockHandler.mock.calls[0][1];
      expect(context).toHaveProperty('projectPath');
      expect(context).toHaveProperty('config', null);
      expect(context).toHaveProperty('logger');
      expect(context.logger).toHaveProperty('info');
      expect(context.logger).toHaveProperty('error');
      expect(context.logger).toHaveProperty('warn');
    });
  });

  // ============================================================================
  // startServer Tests
  // ============================================================================

  describe('startServer', () => {
    it('should create StdioServerTransport and connect', async () => {
      // Arrange
      const { startServer } = await import('../index.js');

      // Act
      await startServer();

      // Assert
      expect(mockServer.connect).toHaveBeenCalledWith(mockStdioTransport);
    });
  });
});
