/**
 * Tool Registry - Central definition of all MCP tools
 */

import { ToolDefinition } from '../types';

/**
 * All available tools in the MCP server
 * Add new tools here as we implement them
 */
export const TOOLS: Record<string, ToolDefinition> = {
  evaluate_commit: {
    name: 'evaluate_commit',
    description:
      'Evaluate a git commit using CodeWave multi-agent AI analysis. Returns code quality, complexity, technical debt, test coverage, and functional impact metrics. Can use .codewave.config.json OR pass provider/api_key/model directly.',
    inputSchema: {
      type: 'object',
      properties: {
        commit_hash: {
          type: 'string',
          description: 'Git commit hash to evaluate (e.g., HEAD, abc123, or full SHA)',
        },
        repo_path: {
          type: 'string',
          description: 'Path to git repository (default: current working directory)',
        },
        depth: {
          type: 'string',
          enum: ['fast', 'normal', 'deep'],
          description: 'Analysis depth mode: fast (quick), normal (default), deep (thorough)',
        },
        provider: {
          type: 'string',
          enum: ['openai', 'anthropic', 'groq', 'google', 'ollama', 'xai', 'lm-studio'],
          description: 'LLM provider (optional - uses config file if not provided)',
        },
        api_key: {
          type: 'string',
          description: 'API key for the LLM provider (optional - uses config file if not provided)',
        },
        model: {
          type: 'string',
          description: 'Model name (optional - uses provider default if not provided)',
        },
        save: {
          type: 'boolean',
          description: 'Save evaluation results to .evaluated-commits folder (default: false). Enable this if you want to use get_author_stats or generate_okr later.',
        },
      },
      required: ['commit_hash'],
    },
  },

  // ============================================================================
  // CONFIGURATION TOOLS
  // ============================================================================

  check_config: {
    name: 'check_config',
    description:
      'Check if CodeWave configuration exists and is valid. Returns provider, model, and enabled agents. Use this before running evaluations to verify setup.',
    inputSchema: {
      type: 'object',
      properties: {
        repo_path: {
          type: 'string',
          description: 'Path to repository (default: current working directory)',
        },
      },
    },
  },

  // ============================================================================
  // REPORT & DATA RETRIEVAL TOOLS
  // ============================================================================

  list_evaluations: {
    name: 'list_evaluations',
    description:
      'List all commit evaluations from .evaluated-commits folder. Supports filtering by author and date. Use this to browse past evaluations before retrieving specific reports.',
    inputSchema: {
      type: 'object',
      properties: {
        repo_path: {
          type: 'string',
          description: 'Path to repository (default: current working directory)',
        },
        author: {
          type: 'string',
          description: 'Filter by author name (case-insensitive partial match)',
        },
        since: {
          type: 'string',
          description: 'Only evaluations after this date (ISO format: 2024-01-01)',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of results (default: 20, max: 100)',
        },
      },
    },
  },

  get_report: {
    name: 'get_report',
    description:
      'Get detailed evaluation report for a specific commit. Returns metrics, agent summaries, and concerns. Use list_evaluations first to find available commit hashes.',
    inputSchema: {
      type: 'object',
      properties: {
        commit_hash: {
          type: 'string',
          description: 'Commit hash (short or full) to retrieve report for',
        },
        repo_path: {
          type: 'string',
          description: 'Path to repository (default: current working directory)',
        },
        format: {
          type: 'string',
          enum: ['full', 'summary', 'metrics_only'],
          description: 'Response detail level: full (all data), summary (default), metrics_only (just numbers)',
        },
      },
      required: ['commit_hash'],
    },
  },

  // ============================================================================
  // ANALYTICS TOOLS
  // ============================================================================

  get_author_stats: {
    name: 'get_author_stats',
    description:
      'Get aggregated code quality statistics for a developer. Analyzes their evaluated commits to identify strengths, weaknesses, and trends. No LLM calls required.',
    inputSchema: {
      type: 'object',
      properties: {
        author: {
          type: 'string',
          description: 'Author name to analyze (case-insensitive partial match)',
        },
        repo_path: {
          type: 'string',
          description: 'Path to repository (default: current working directory)',
        },
        since: {
          type: 'string',
          description: 'Only include evaluations after this date (ISO format: 2024-01-01)',
        },
        limit: {
          type: 'number',
          description: 'Maximum commits to analyze (default: 50)',
        },
      },
      required: ['author'],
    },
  },

  // ============================================================================
  // BATCH OPERATIONS
  // ============================================================================

  batch_evaluate: {
    name: 'batch_evaluate',
    description:
      'Evaluate multiple commits in a single call. Supports "last:N" syntax (e.g., "last:100") or comma-separated hashes. Returns per-commit results and aggregated summary metrics. Runs up to 10 evaluations in parallel.',
    inputSchema: {
      type: 'object',
      properties: {
        commits: {
          type: 'string',
          description:
            'Commits to evaluate: "last:N" for last N commits, or comma-separated hashes (e.g., "abc123,def456,HEAD")',
        },
        repo_path: {
          type: 'string',
          description: 'Path to git repository (default: current working directory)',
        },
        depth: {
          type: 'string',
          enum: ['fast', 'normal', 'deep'],
          description: 'Analysis depth mode: fast (quick), normal (default), deep (thorough)',
        },
        save: {
          type: 'boolean',
          description: 'Save evaluation results to .evaluated-commits folder (default: true)',
        },
        provider: {
          type: 'string',
          enum: ['openai', 'anthropic', 'groq', 'google', 'ollama', 'xai', 'lm-studio'],
          description: 'LLM provider (optional - uses config file if not provided)',
        },
        api_key: {
          type: 'string',
          description: 'API key for the LLM provider (optional - uses config file if not provided)',
        },
        model: {
          type: 'string',
          description: 'Model name (optional - uses provider default if not provided)',
        },
      },
      required: ['commits'],
    },
  },

  compare_commits: {
    name: 'compare_commits',
    description:
      'Compare metrics between two commits to show improvement or regression. Reads from saved evaluations (no API calls). Use this to track code quality changes over time.',
    inputSchema: {
      type: 'object',
      properties: {
        commit_a: {
          type: 'string',
          description: 'First commit hash (baseline) - supports partial match',
        },
        commit_b: {
          type: 'string',
          description: 'Second commit hash (to compare against baseline) - supports partial match',
        },
        repo_path: {
          type: 'string',
          description: 'Path to repository (default: current working directory)',
        },
      },
      required: ['commit_a', 'commit_b'],
    },
  },

  get_team_stats: {
    name: 'get_team_stats',
    description:
      'Get aggregated code quality statistics for all authors in a repository. Analyzes all evaluated commits and groups by author. No API calls required - reads from saved evaluations.',
    inputSchema: {
      type: 'object',
      properties: {
        repo_path: {
          type: 'string',
          description: 'Path to repository (default: current working directory)',
        },
        since: {
          type: 'string',
          description: 'Only include evaluations after this date (ISO format: 2024-01-01)',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of authors to return (default: 10)',
        },
      },
    },
  },

  export_report: {
    name: 'export_report',
    description:
      'Export evaluation report to a file in HTML, Markdown, or JSON format. Reads from saved evaluations and generates formatted output.',
    inputSchema: {
      type: 'object',
      properties: {
        commit_hash: {
          type: 'string',
          description: 'Commit hash to export (supports partial match)',
        },
        output_path: {
          type: 'string',
          description: 'File path where the report will be saved',
        },
        format: {
          type: 'string',
          enum: ['html', 'md', 'json'],
          description: 'Output format: html (default), md (markdown), or json',
        },
        repo_path: {
          type: 'string',
          description: 'Path to repository (default: current working directory)',
        },
      },
      required: ['commit_hash', 'output_path'],
    },
  },

  // ============================================================================
  // OKR GENERATION TOOLS
  // ============================================================================

  generate_okr: {
    name: 'generate_okr',
    description:
      'Generate personalized OKRs (Objectives and Key Results) and improvement action plan for a developer using AI analysis. Requires valid configuration with API key. Can optionally save results to disk.',
    inputSchema: {
      type: 'object',
      properties: {
        author: {
          type: 'string',
          description: 'Author name to generate OKRs for',
        },
        repo_path: {
          type: 'string',
          description: 'Path to repository (default: current working directory)',
        },
        since: {
          type: 'string',
          description: 'Only include evaluations after this date',
        },
        save: {
          type: 'boolean',
          description: 'Save OKRs to .evaluated-commits/.okrs/ folder (default: true)',
        },
        provider: {
          type: 'string',
          enum: ['openai', 'anthropic', 'groq', 'google', 'ollama', 'xai', 'lm-studio'],
          description: 'LLM provider (optional - uses config file if not provided)',
        },
        api_key: {
          type: 'string',
          description: 'API key for the LLM provider (optional - uses config file if not provided)',
        },
        model: {
          type: 'string',
          description: 'Model name (optional - uses provider default if not provided)',
        },
      },
      required: ['author'],
    },
  },
};

/**
 * Get all tool definitions as array (for ListToolsRequestSchema)
 */
export function getAllTools(): ToolDefinition[] {
  return Object.values(TOOLS);
}

/**
 * Get tool definition by name
 */
export function getTool(name: string): ToolDefinition | undefined {
  return TOOLS[name];
}

/**
 * Validate tool name exists
 */
export function isValidTool(name: string): boolean {
  return name in TOOLS;
}
