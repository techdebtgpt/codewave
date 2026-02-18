/**
 * Tool Handlers - All tool implementations
 * Enhanced with comprehensive error handling and logging
 */

import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { ContextualToolHandler, ToolResponse } from '../types';
import { loadConfig, configExists } from '../../config/config-loader';
import { DEFAULT_CONFIG } from '../../config/default-config';
import { AppConfig } from '../../config/config.interface';
import { ConfigValidationError } from '../../config/config-validator';
import { createAgentRegistry, getEvaluationRoot, saveEvaluationReports, createEvaluationDirectory } from '../../../cli/utils/shared.utils';
import { CommitEvaluationOrchestrator } from '../../orchestrator/commit-evaluation-orchestrator';
import { getCommitDiff, extractCommitHash, extractFilesFromDiff, generateDiffHash } from '../../../cli/utils/git-utils';
import { parseCommitStats } from '../../common/utils/commit-utils';
import { AuthorStatsAggregatorService } from '../../services/author-stats-aggregator.service';
import { OkrAgentService } from '../../services/okr-agent.service';
import { OkrOrchestrator } from '../../orchestrator/okr-orchestrator';
import { generateEnhancedHtmlReport } from '../../formatters/html-report-formatter-enhanced';
import { generateConversationTranscript } from '../../formatters/conversation-transcript-formatter';
import { AgentResult } from '../../agents/agent.interface';
import pLimit from 'p-limit';

// ============================================================================
// CONSTANTS: List Evaluations
// ============================================================================

const DEFAULT_EVALUATION_LIMIT = 20;
const MAX_EVALUATION_LIMIT = 100;
const DEFAULT_AUTHOR_STATS_LIMIT = 50;

// ============================================================================
// CONSTANTS
// ============================================================================

const VALID_PROVIDERS = ['openai', 'anthropic', 'groq', 'google', 'ollama', 'xai', 'lm-studio'] as const;
const VALID_DEPTHS = ['fast', 'normal', 'deep'] as const;
const VALID_FORMATS = ['full', 'summary', 'metrics_only'] as const;
const VALID_EXPORT_FORMATS = ['html', 'md', 'json'] as const;
const COMMIT_HASH_PATTERN = /^[a-fA-F0-9]{4,40}$|^HEAD(~\d+)?(\^+)?$/;

// ============================================================================
// CONSOLE SUPPRESSION FOR MCP
// ============================================================================
// MCP uses stdio for JSON-RPC communication. Any console output to stdout
// interferes with the protocol and causes JSON parsing errors.
// This wrapper suppresses console output during long-running operations
// like evaluation and OKR generation.

interface ConsoleMethods {
  log: typeof console.log;
  info: typeof console.info;
  warn: typeof console.warn;
  error: typeof console.error;
}

/**
 * Suppress console output during an async operation.
 * This prevents emoji progress messages (🚀, 📦, ✅) from interfering
 * with MCP stdio JSON-RPC protocol.
 *
 * Note: This only affects MCP handlers. CLI uses a separate code path
 * and is NOT affected by this suppression.
 *
 * @param fn - Async function to execute with suppressed console
 * @returns The result of the async function
 */
export async function withSuppressedConsole<T>(fn: () => Promise<T>): Promise<T> {
  // Save original console methods
  const original: ConsoleMethods = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
  };

  // Replace with no-ops (suppress output to stdout)
  // eslint-disable-next-line @typescript-eslint/no-empty-function
  const noop = () => {};
  console.log = noop;
  console.info = noop;
  console.warn = noop;
  // Keep console.error but redirect to stderr (doesn't interfere with MCP)
  // No prefix needed - messages already contain [INFO], [WARN], or [ERROR] from logger
  console.error = (...args: unknown[]) => {
    process.stderr.write(`${args.map(String).join(' ')}\n`);
  };

  try {
    return await fn();
  } finally {
    // Always restore original console methods
    console.log = original.log;
    console.info = original.info;
    console.warn = original.warn;
    console.error = original.error;
  }
}

// ============================================================================
// HELPER TYPES
// ============================================================================

export interface ValidationError {
  field: string;
  message: string;
  value?: unknown;
}

interface EvaluationTiming {
  startTime: number;
  configLoadedAt?: number;
  diffFetchedAt?: number;
  evaluationStartedAt?: number;
  evaluationEndedAt?: number;
  totalDurationMs?: number;
}

// ============================================================================
// HELPER FUNCTIONS: Error Response Builders
// ============================================================================

/**
 * Create a standardized error response
 */
export function createErrorResponse(
  error: string,
  message: string,
  details?: Record<string, unknown>,
): ToolResponse {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            error,
            message,
            timestamp: new Date().toISOString(),
            ...details,
          },
          null,
          2,
        ),
      },
    ],
    isError: true,
  };
}

/**
 * Create a validation error response with multiple errors
 */
export function createValidationErrorResponse(errors: ValidationError[]): ToolResponse {
  return createErrorResponse('Validation failed', 'One or more input parameters are invalid', {
    validationErrors: errors,
    hint: 'Please check the parameter values and try again.',
  });
}

function createStaticAnalysisConfigValidationResponse(
  configPath: string,
  error: ConfigValidationError
): ToolResponse {
  return createErrorResponse(
    'Configuration load failed',
    'Config file contains invalid staticAnalysis values.',
    {
      path: configPath,
      configPath,
      validationErrors: error.issues,
      hint: 'Update staticAnalysis values in .codewave.config.json to match supported constraints.',
    }
  );
}

// ============================================================================
// HELPER FUNCTIONS: Validation
// ============================================================================

/**
 * Validate all input parameters
 */
export function validateInputs(args: {
  commit_hash: string;
  repo_path?: string;
  depth?: string;
  provider?: string;
  api_key?: string;
  model?: string;
}): ValidationError[] {
  const errors: ValidationError[] = [];

  // Validate commit_hash (required)
  if (!args.commit_hash) {
    errors.push({
      field: 'commit_hash',
      message: 'commit_hash is required',
    });
  } else if (!COMMIT_HASH_PATTERN.test(args.commit_hash)) {
    errors.push({
      field: 'commit_hash',
      message: 'Invalid commit hash format. Expected a git SHA (4-40 hex chars) or HEAD reference.',
      value: args.commit_hash,
    });
  }

  // Validate depth (optional, but must be valid if provided)
  if (args.depth && !VALID_DEPTHS.includes(args.depth as typeof VALID_DEPTHS[number])) {
    errors.push({
      field: 'depth',
      message: `Invalid depth value. Must be one of: ${VALID_DEPTHS.join(', ')}`,
      value: args.depth,
    });
  }

  // Validate provider (optional, but must be valid if provided)
  if (args.provider && !VALID_PROVIDERS.includes(args.provider as typeof VALID_PROVIDERS[number])) {
    errors.push({
      field: 'provider',
      message: `Invalid provider. Must be one of: ${VALID_PROVIDERS.join(', ')}`,
      value: args.provider,
    });
  }

  // Validate inline config completeness (if any inline param is provided, all must be)
  const hasProvider = !!args.provider;
  const hasApiKey = !!args.api_key;
  const hasModel = !!args.model;
  const inlineParamCount = [hasProvider, hasApiKey, hasModel].filter(Boolean).length;

  if (inlineParamCount > 0 && inlineParamCount < 3) {
    const missing: string[] = [];
    if (!hasProvider) missing.push('provider');
    if (!hasApiKey) missing.push('api_key');
    if (!hasModel) missing.push('model');
    errors.push({
      field: 'inline_config',
      message: `Incomplete inline config. If using inline parameters, all three are required: provider, api_key, model. Missing: ${missing.join(', ')}`,
    });
  }

  // Validate api_key is not empty string
  if (hasApiKey && args.api_key!.trim().length === 0) {
    errors.push({
      field: 'api_key',
      message: 'api_key cannot be empty',
    });
  }

  // Validate model is not empty string
  if (hasModel && args.model!.trim().length === 0) {
    errors.push({
      field: 'model',
      message: 'model cannot be empty',
    });
  }

  return errors;
}

/**
 * Check if a path is a valid git repository
 */
export function isGitRepository(repoPath: string): { valid: boolean; error?: string } {
  try {
    const gitDir = path.join(repoPath, '.git');
    if (!fs.existsSync(repoPath)) {
      return { valid: false, error: `Path does not exist: ${repoPath}` };
    }
    if (!fs.statSync(repoPath).isDirectory()) {
      return { valid: false, error: `Path is not a directory: ${repoPath}` };
    }
    if (!fs.existsSync(gitDir)) {
      return { valid: false, error: `Not a git repository (no .git folder): ${repoPath}` };
    }
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: `Failed to check git repository: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ============================================================================
// HELPER FUNCTIONS: Config Building
// ============================================================================

/**
 * Build a config from inline parameters (when no config file exists)
 */
export function buildInlineConfig(
  provider: string,
  apiKey: string,
  model: string,
  depth: 'fast' | 'normal' | 'deep' = 'normal',
): AppConfig {
  return {
    apiKeys: {
      ...DEFAULT_CONFIG.apiKeys,
      [provider]: apiKey,
    },
    llm: {
      provider: provider as AppConfig['llm']['provider'],
      model: model,
      temperature: DEFAULT_CONFIG.llm.temperature,
      maxTokens: DEFAULT_CONFIG.llm.maxTokens,
      baseUrl: DEFAULT_CONFIG.llm.baseUrl,
    },
    agents: {
      ...DEFAULT_CONFIG.agents,
      depthMode: depth,
    },
    output: { ...DEFAULT_CONFIG.output },
    tracing: { ...DEFAULT_CONFIG.tracing },
    documentation: DEFAULT_CONFIG.documentation
      ? { ...DEFAULT_CONFIG.documentation }
      : undefined,
    staticAnalysis: DEFAULT_CONFIG.staticAnalysis
      ? {
          ...DEFAULT_CONFIG.staticAnalysis,
          semgrep: { ...DEFAULT_CONFIG.staticAnalysis.semgrep },
          qlty: {
            ...DEFAULT_CONFIG.staticAnalysis.qlty,
            smells: { ...DEFAULT_CONFIG.staticAnalysis.qlty.smells },
          },
          excludedPaths: [...DEFAULT_CONFIG.staticAnalysis.excludedPaths],
        }
      : undefined,
  };
}

// ============================================================================
// HELPER FUNCTIONS: Error Classification
// ============================================================================

/**
 * Classify and format errors from the evaluation process
 */
export function classifyError(error: unknown): {
  type: string;
  message: string;
  details?: Record<string, unknown>;
  suggestion?: string;
} {
  const errorMessage = error instanceof Error ? error.message : String(error);
  const errorString = errorMessage.toLowerCase();

  // API Key errors
  if (errorString.includes('api key') || errorString.includes('apikey') || errorString.includes('unauthorized') || errorString.includes('401')) {
    return {
      type: 'API_KEY_ERROR',
      message: 'Invalid or missing API key',
      details: { originalError: errorMessage },
      suggestion: 'Check that your API key is correct and has not expired.',
    };
  }

  // Rate limit errors
  if (errorString.includes('rate limit') || errorString.includes('429') || errorString.includes('too many requests')) {
    return {
      type: 'RATE_LIMIT_ERROR',
      message: 'API rate limit exceeded',
      details: { originalError: errorMessage },
      suggestion: 'Wait a few minutes before retrying, or consider using a different API key.',
    };
  }

  // Network errors
  if (errorString.includes('network') || errorString.includes('econnrefused') || errorString.includes('enotfound') || errorString.includes('timeout')) {
    return {
      type: 'NETWORK_ERROR',
      message: 'Network connection failed',
      details: { originalError: errorMessage },
      suggestion: 'Check your internet connection and try again.',
    };
  }

  // Model not found
  if (errorString.includes('model') && (errorString.includes('not found') || errorString.includes('does not exist'))) {
    return {
      type: 'MODEL_NOT_FOUND',
      message: 'The specified model was not found',
      details: { originalError: errorMessage },
      suggestion: 'Check that the model name is correct for your provider.',
    };
  }

  // Git errors
  if (errorString.includes('git') || errorString.includes('commit') || errorString.includes('repository')) {
    return {
      type: 'GIT_ERROR',
      message: 'Git operation failed',
      details: { originalError: errorMessage },
      suggestion: 'Ensure the commit hash exists and the repository is valid.',
    };
  }

  // Token/context limit errors
  if (errorString.includes('token') || errorString.includes('context length') || errorString.includes('too long')) {
    return {
      type: 'TOKEN_LIMIT_ERROR',
      message: 'Input too large for the model',
      details: { originalError: errorMessage },
      suggestion: 'The commit diff may be too large. Try evaluating a smaller commit.',
    };
  }

  // Default: unknown error
  return {
    type: 'UNKNOWN_ERROR',
    message: errorMessage,
    details: error instanceof Error ? { stack: error.stack } : undefined,
    suggestion: 'An unexpected error occurred. Check the error details for more information.',
  };
}

// ============================================================================
// HELPER FUNCTIONS: Evaluation Directory Lookup
// ============================================================================

type EvalDirResult =
  | { found: true; dir: string }
  | { found: false; error: 'not_found' }
  | { found: false; error: 'ambiguous'; matches: string[] };

/**
 * Find evaluation directory by commit hash with exact match priority.
 * This prevents ambiguity when one directory name is a prefix of another.
 * E.g., "1fac813" should match "1fac813" exactly, not report ambiguity with "1fac8137"
 */
export function findEvaluationDirectory(evalRoot: string, hash: string): EvalDirResult {
  const dirs = fs.readdirSync(evalRoot).filter((d) => {
    // Only include directories that look like commit hashes (not .okrs, index.json, etc.)
    return fs.statSync(path.join(evalRoot, d)).isDirectory() && !d.startsWith('.');
  });
  const hashLower = hash.toLowerCase();

  // Priority 1: Exact match
  const exactMatch = dirs.find((dir) => dir.toLowerCase() === hashLower);
  if (exactMatch) {
    return { found: true, dir: exactMatch };
  }

  // Priority 2: Partial match (startsWith)
  const matchingDirs = dirs.filter((dir) => dir.toLowerCase().startsWith(hashLower));

  if (matchingDirs.length === 0) {
    return { found: false, error: 'not_found' };
  }

  if (matchingDirs.length > 1) {
    return { found: false, error: 'ambiguous', matches: matchingDirs.slice(0, 5) };
  }

  return { found: true, dir: matchingDirs[0] };
}

// ============================================================================
// MAIN HANDLER
// ============================================================================

/**
 * Handler: evaluate_commit
 * Evaluates a git commit using CodeWave's multi-agent AI analysis
 */
export const handleEvaluateCommit: ContextualToolHandler = async (
  args,
  context,
): Promise<ToolResponse> => {
  // Initialize timing
  const timing: EvaluationTiming = {
    startTime: Date.now(),
  };

  // Extract parameters
  const { commit_hash, repo_path, depth = 'normal', provider, api_key, model, save = false } = args as {
    commit_hash: string;
    repo_path?: string;
    depth?: 'fast' | 'normal' | 'deep';
    provider?: string;
    api_key?: string;
    model?: string;
    save?: boolean;
  };

  const projectPath = repo_path || context.projectPath;
  const configFilePath = path.join(projectPath, '.codewave.config.json');

  // Log start with all parameters (mask api_key for security)
  context.logger.info('=== evaluate_commit START ===');
  context.logger.info(`Parameters: commit_hash=${commit_hash}, repo_path=${projectPath}, depth=${depth}`);
  if (provider) {
    context.logger.info(`Inline config: provider=${provider}, model=${model}, api_key=${api_key ? '***' + api_key.slice(-4) : 'not provided'}`);
  }

  try {
    // ========================================================================
    // STEP 1: Input Validation
    // ========================================================================
    context.logger.info('Step 1: Validating inputs...');
    const validationErrors = validateInputs({ commit_hash, repo_path, depth, provider, api_key, model });

    if (validationErrors.length > 0) {
      context.logger.error(`Validation failed with ${validationErrors.length} error(s)`);
      validationErrors.forEach((err) => context.logger.error(`  - ${err.field}: ${err.message}`));
      return createValidationErrorResponse(validationErrors);
    }
    context.logger.info('Input validation passed');

    // ========================================================================
    // STEP 2: Git Repository Validation
    // ========================================================================
    context.logger.info('Step 2: Validating git repository...');
    const gitCheck = isGitRepository(projectPath);

    if (!gitCheck.valid) {
      context.logger.error(`Git validation failed: ${gitCheck.error}`);
      return createErrorResponse('Invalid repository', gitCheck.error || 'Not a valid git repository', {
        repo_path: projectPath,
        hint: 'Ensure the path points to a valid git repository with a .git folder.',
      });
    }
    context.logger.info(`Git repository validated: ${projectPath}`);

    // ========================================================================
    // STEP 3: Configuration Loading
    // ========================================================================
    context.logger.info('Step 3: Loading configuration...');
    let config: AppConfig;
    let configSource: 'inline' | 'file';

    const hasInlineConfig = provider && api_key && model;
    const hasConfigFile = configExists(configFilePath);

    if (hasInlineConfig) {
      configSource = 'inline';
      context.logger.info(`Using INLINE config: provider=${provider}, model=${model}`);
      config = buildInlineConfig(provider, api_key, model, depth as 'fast' | 'normal' | 'deep');
    } else if (hasConfigFile) {
      configSource = 'file';
      context.logger.info(`Using CONFIG FILE: ${configFilePath}`);

      let loadedConfig: AppConfig | null;
      try {
        loadedConfig = loadConfig(configFilePath);
      } catch (configError) {
        if (configError instanceof ConfigValidationError) {
          context.logger.error(`Config validation error: ${configError.message}`);
          return createStaticAnalysisConfigValidationResponse(configFilePath, configError);
        }

        context.logger.error(`Config parse/load error: ${configError}`);
        return createErrorResponse(
          'Configuration load failed',
          'Failed to load .codewave.config.json. Please check the file format.',
          {
            configPath: configFilePath,
            originalError:
              configError instanceof Error ? configError.message : String(configError),
            hint: 'Ensure the config file is valid JSON and follows the expected schema.',
          }
        );
      }

      if (!loadedConfig) {
        context.logger.error('Failed to parse config file');
        return createErrorResponse('Configuration load failed', 'Failed to load .codewave.config.json. Please check the file format.', {
          configPath: configFilePath,
          hint: 'Ensure the config file is valid JSON and follows the expected schema.',
        });
      }
      config = loadedConfig;
      config.agents.depthMode = depth as 'fast' | 'normal' | 'deep';
      context.logger.info(`Config loaded: provider=${config.llm.provider}, model=${config.llm.model}`);
    } else {
      context.logger.error('No configuration available');
      return createErrorResponse(
        'Configuration required',
        'No .codewave.config.json found and no inline config provided.',
        {
          projectPath,
          hint: 'Either create a config file with "codewave config --init" or provide provider, api_key, and model parameters.',
        },
      );
    }

    timing.configLoadedAt = Date.now();
    context.logger.info(`Config loaded in ${timing.configLoadedAt - timing.startTime}ms`);

    // ========================================================================
    // STEP 4: API Key Verification
    // ========================================================================
    context.logger.info('Step 4: Verifying API key...');
    const activeProvider = config.llm.provider;
    const activeApiKey = config.apiKeys[activeProvider];

    if (!activeApiKey) {
      context.logger.error(`No API key found for provider: ${activeProvider}`);
      return createErrorResponse('API key not configured', `No API key found for provider: ${activeProvider}`, {
        provider: activeProvider,
        configSource,
        hint: configSource === 'file'
          ? `Add the API key to your .codewave.config.json under apiKeys.${activeProvider}`
          : 'Provide a valid api_key parameter.',
      });
    }

    // Warn if API key looks suspicious (too short, placeholder, etc.)
    if (activeApiKey.length < 10) {
      context.logger.warn(`API key for ${activeProvider} seems unusually short (${activeApiKey.length} chars)`);
    }
    if (activeApiKey.includes('your_') || activeApiKey.includes('xxx') || activeApiKey.includes('placeholder')) {
      context.logger.warn(`API key for ${activeProvider} appears to be a placeholder`);
    }

    context.logger.info(`API key verified for provider: ${activeProvider} (key ending in ...${activeApiKey.slice(-4)})`);

    // ========================================================================
    // STEP 5: Fetch Commit Diff
    // ========================================================================
    context.logger.info(`Step 5: Fetching diff for commit: ${commit_hash}...`);

    let diff: string;
    try {
      diff = getCommitDiff(commit_hash, projectPath);
    } catch (gitError) {
      context.logger.error(`Git diff fetch failed: ${gitError}`);
      return createErrorResponse('Git operation failed', `Failed to get diff for commit: ${commit_hash}`, {
        commit_hash,
        repo_path: projectPath,
        originalError: gitError instanceof Error ? gitError.message : String(gitError),
        hint: 'Ensure the commit hash exists in the repository. Use "git log" to verify.',
      });
    }

    if (!diff || diff.trim().length === 0) {
      context.logger.warn(`Empty diff returned for commit: ${commit_hash}`);
      return createErrorResponse('No diff found', `Commit ${commit_hash} has no changes or does not exist.`, {
        commit_hash,
        hint: 'This might be an empty commit or a merge commit. Try a different commit hash.',
      });
    }

    timing.diffFetchedAt = Date.now();
    const diffLines = diff.split('\n').length;
    const diffSize = diff.length;
    const filesChanged = extractFilesFromDiff(diff);
    context.logger.info(`Diff fetched in ${timing.diffFetchedAt - (timing.configLoadedAt || timing.startTime)}ms`);
    context.logger.info(`Diff stats: ${diffLines} lines, ${diffSize} bytes`);

    // Warn if diff is very large
    if (diffSize > 100000) {
      context.logger.warn(`Large diff detected (${diffSize} bytes). Evaluation may take longer or hit token limits.`);
    }

    // ========================================================================
    // STEP 6: Resolve Commit Hash
    // ========================================================================
    context.logger.info('Step 6: Resolving commit hash...');
    let resolvedHash = extractCommitHash(diff);
    if (!resolvedHash) {
      resolvedHash = generateDiffHash(diff);
      context.logger.info(`Generated hash from diff: ${resolvedHash}`);
    } else {
      context.logger.info(`Extracted commit hash: ${resolvedHash}`);
    }

    // ========================================================================
    // STEP 7: Create Agent Registry & Orchestrator
    // ========================================================================
    context.logger.info('Step 7: Creating agent registry and orchestrator...');
    context.logger.info(`Enabled agents (${config.agents.enabled.length}): ${config.agents.enabled.join(', ')}`);

    let agentRegistry;
    let orchestrator;
    try {
      agentRegistry = createAgentRegistry(config);
      orchestrator = new CommitEvaluationOrchestrator(agentRegistry, config);
      context.logger.info('Orchestrator created successfully');
    } catch (registryError) {
      context.logger.error(`Failed to create agent registry: ${registryError}`);
      return createErrorResponse('Agent initialization failed', 'Failed to initialize the evaluation agents.', {
        originalError: registryError instanceof Error ? registryError.message : String(registryError),
        hint: 'This might be a configuration issue. Check your agent settings.',
      });
    }

    // ========================================================================
    // STEP 8: Run Evaluation
    // ========================================================================
    context.logger.info('Step 8: Starting evaluation...');
    context.logger.info(`Evaluation settings: depth=${depth}, provider=${activeProvider}, model=${config.llm.model}`);

    timing.evaluationStartedAt = Date.now();

    const evalContext = {
      commitDiff: diff,
      filesChanged,
      commitHash: resolvedHash,
      repoPath: projectPath,
      config,
    };

    let evaluationResult;
    try {
      // Suppress console output during evaluation to prevent emoji progress
      // messages from interfering with MCP stdio JSON-RPC protocol
      evaluationResult = await withSuppressedConsole(() =>
        orchestrator.evaluateCommit(evalContext, {
          streaming: false,
          threadId: `mcp-eval-${Date.now()}`,
          outputMode: 'mcp',
        })
      );
    } catch (evalError) {
      timing.evaluationEndedAt = Date.now();
      const evalDuration = timing.evaluationEndedAt - timing.evaluationStartedAt;
      context.logger.error(`Evaluation failed after ${evalDuration}ms: ${evalError}`);

      const classified = classifyError(evalError);
      return createErrorResponse(classified.type, classified.message, {
        ...classified.details,
        commit_hash,
        provider: activeProvider,
        model: config.llm.model,
        evaluationDurationMs: evalDuration,
        suggestion: classified.suggestion,
      });
    }

    timing.evaluationEndedAt = Date.now();
    const evalDuration = timing.evaluationEndedAt - timing.evaluationStartedAt;
    context.logger.info(`Evaluation completed in ${evalDuration}ms`);

    // ========================================================================
    // STEP 9: Process Results
    // ========================================================================
    context.logger.info('Step 9: Processing results...');
    const results = evaluationResult.agentResults || [];
    context.logger.info(`Received ${results.length} agent results`);

    // Check for empty results - likely indicates API/model error that wasn't thrown
    if (results.length === 0) {
      context.logger.error('No agent results returned - evaluation failed silently');
      return createErrorResponse(
        'Evaluation returned no results',
        'The evaluation completed but returned no agent results. This usually indicates an invalid API key or model.',
        {
          commit_hash,
          provider: activeProvider,
          model: config.llm.model,
          configSource,
          evaluationDurationMs: evalDuration,
          hint: 'Verify your API key is valid and the model name is correct for your provider.',
          suggestion: 'Try testing your API key directly with the provider to confirm it works.',
        },
      );
    }

    // Extract metrics
    const metrics: Record<string, number> = {};
    let metricsCount = 0;
    for (const result of results) {
      if (result.metrics) {
        for (const [key, value] of Object.entries(result.metrics)) {
          if (typeof value === 'number') {
            if (metrics[key] !== undefined) {
              metrics[key] = (metrics[key] + value) / 2;
            } else {
              metrics[key] = value;
            }
            metricsCount++;
          }
        }
      }
    }
    context.logger.info(`Extracted ${Object.keys(metrics).length} unique metrics from ${metricsCount} values`);

    // ========================================================================
    // STEP 10: Build Response
    // ========================================================================
    timing.totalDurationMs = Date.now() - timing.startTime;
    context.logger.info('Step 10: Building response...');

    const response: Record<string, unknown> = {
      success: true,
      commit_hash: resolvedHash,
      depth,
      provider: `${activeProvider} (${config.llm.model})`,
      configSource,
      metrics,
      agentCount: results.length,
      timing: {
        totalDurationMs: timing.totalDurationMs,
        evaluationDurationMs: evalDuration,
      },
      developerOverview: evaluationResult.developerOverview,
      agentSummaries: results.map((r: Record<string, unknown>) => ({
        agent: r.agentName || r.agentRole,
        summary: r.summary,
        concerns: r.concerns || [],
      })),
    };

    if (evaluationResult.staticAnalysis?.summary) {
      response.staticAnalysisSummary = {
        available: evaluationResult.staticAnalysis.summary.available,
        counts: evaluationResult.staticAnalysis.summary.counts,
        timing: evaluationResult.staticAnalysis.summary.timing,
        truncated: evaluationResult.staticAnalysis.summary.truncated,
        totalBeforeCap: evaluationResult.staticAnalysis.summary.totalBeforeCap,
        warnings: evaluationResult.staticAnalysis.summary.warnings,
      };
    }

    // ========================================================================
    // STEP 11: Optional Save to Disk
    // ========================================================================
    if (save) {
      context.logger.info('Step 11: Saving evaluation to disk...');
      try {
        // Get commit metadata using git
        let commitAuthor: string | undefined;
        let commitMessage: string | undefined;
        let commitDate: string | undefined;

        const showResult = spawnSync(
          'git',
          ['show', '--no-patch', '--format=%an|||%s|||%aI', resolvedHash],
          { cwd: projectPath, encoding: 'utf-8' }
        );

        if (showResult.status === 0 && showResult.stdout) {
          const [author, message, date] = showResult.stdout.trim().split('|||');
          commitAuthor = author;
          commitMessage = message;
          commitDate = date;
        }

        // Create evaluation directory
        const outputDir = await createEvaluationDirectory(resolvedHash, projectPath);

        // Calculate commit statistics from diff
        const commitStats = parseCommitStats(diff);

        // Prepare metadata
        const metadata = {
          timestamp: new Date().toISOString(),
          commitHash: resolvedHash,
          commitAuthor,
          commitMessage,
          commitDate,
          source: 'commit' as const,
          commitStats,
        };

        // Save all reports
        await saveEvaluationReports({
          agentResults: results,
          outputDir,
          metadata,
          diff,
          developerOverview: evaluationResult.developerOverview,
          staticAnalysis: evaluationResult.staticAnalysis,
        });

        response.savedTo = `.evaluated-commits/${resolvedHash}`;
        context.logger.info(`Evaluation saved to: ${outputDir}`);
      } catch (saveError) {
        context.logger.warn(`Failed to save evaluation: ${saveError}`);
        response.saveWarning = 'Evaluation completed but failed to save to disk.';
      }
    }

    context.logger.info('=== evaluate_commit COMPLETE ===');
    context.logger.info(`Total duration: ${timing.totalDurationMs}ms | Agents: ${results.length} | Metrics: ${Object.keys(metrics).length}`);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    // Catch-all for any unexpected errors
    const totalDuration = Date.now() - timing.startTime;
    context.logger.error('=== evaluate_commit FAILED (unexpected error) ===');
    context.logger.error(`Error after ${totalDuration}ms: ${error}`);
    if (error instanceof Error && error.stack) {
      context.logger.error(`Stack trace: ${error.stack}`);
    }

    const classified = classifyError(error);
    return createErrorResponse(classified.type, classified.message, {
      ...classified.details,
      commit_hash,
      repo_path: projectPath,
      durationMs: totalDuration,
      suggestion: classified.suggestion,
    });
  }
};

// ============================================================================
// BATCH OPERATIONS
// ============================================================================

const MAX_PARALLEL_EXECUTIONS = 10;
const BATCH_COMMIT_PATTERN = /^last:(\d+)$/i;

/**
 * Handler: batch_evaluate
 * Evaluate multiple commits in a single call
 */
export const handleBatchEvaluate: ContextualToolHandler = async (
  args,
  context,
): Promise<ToolResponse> => {
  const startTime = Date.now();
  context.logger.info('=== batch_evaluate START ===');

  // Extract parameters
  const { commits, repo_path, depth = 'normal', provider, api_key, model, save = true } = args as {
    commits: string;
    repo_path?: string;
    depth?: 'fast' | 'normal' | 'deep';
    provider?: string;
    api_key?: string;
    model?: string;
    save?: boolean;
  };

  const projectPath = repo_path || context.projectPath;

  context.logger.info(`Parameters: commits=${commits}, depth=${depth}, save=${save}`);

  try {
    // ========================================================================
    // STEP 1: Input Validation
    // ========================================================================
    context.logger.info('Step 1: Validating inputs...');

    if (!commits || commits.trim().length === 0) {
      return createErrorResponse(
        'Validation failed',
        'commits parameter is required',
        { hint: 'Use "last:N" for last N commits, or comma-separated hashes like "abc123,def456"' },
      );
    }

    // Validate inline config if partial
    const hasProvider = !!provider;
    const hasApiKey = !!api_key;
    const hasModel = !!model;
    const inlineParamCount = [hasProvider, hasApiKey, hasModel].filter(Boolean).length;

    if (inlineParamCount > 0 && inlineParamCount < 3) {
      const missing: string[] = [];
      if (!hasProvider) missing.push('provider');
      if (!hasApiKey) missing.push('api_key');
      if (!hasModel) missing.push('model');
      return createErrorResponse(
        'Incomplete inline config',
        `If using inline parameters, all three are required. Missing: ${missing.join(', ')}`,
        { hint: 'Either provide all three (provider, api_key, model) or use a config file.' },
      );
    }

    // Validate git repository
    const gitCheck = isGitRepository(projectPath);
    if (!gitCheck.valid) {
      return createErrorResponse('Invalid repository', gitCheck.error || 'Not a valid git repository', {
        repo_path: projectPath,
      });
    }

    // ========================================================================
    // STEP 2: Parse Commits
    // ========================================================================
    context.logger.info('Step 2: Parsing commits...');

    let commitHashes: string[] = [];
    const batchMatch = commits.trim().match(BATCH_COMMIT_PATTERN);

    if (batchMatch) {
      // Handle "last:N" syntax
      const n = parseInt(batchMatch[1], 10);

      if (n < 1) {
        return createErrorResponse(
          'Invalid batch size',
          'N must be at least 1 in "last:N"',
          { value: commits, hint: 'Use "last:1" or higher.' },
        );
      }

      // Get last N commit hashes using git log
      context.logger.info(`Fetching last ${n} commits...`);
      const gitLogResult = spawnSync(
        'git',
        ['log', `-${n}`, '--format=%H'],
        { cwd: projectPath, encoding: 'utf-8' },
      );

      if (gitLogResult.status !== 0) {
        return createErrorResponse(
          'Git operation failed',
          'Failed to get commit history',
          { originalError: gitLogResult.stderr, hint: 'Ensure the repository has commits.' },
        );
      }

      commitHashes = gitLogResult.stdout
        .trim()
        .split('\n')
        .filter((h) => h.length > 0);

      context.logger.info(`Got ${commitHashes.length} commits from git log`);
    } else {
      // Handle comma-separated hashes
      commitHashes = commits
        .split(',')
        .map((h) => h.trim())
        .filter((h) => h.length > 0);

      context.logger.info(`Parsed ${commitHashes.length} comma-separated hashes`);
    }

    // Validate we have commits
    if (commitHashes.length === 0) {
      return createErrorResponse(
        'No commits specified',
        'Could not parse any commits from the input',
        { value: commits, hint: 'Use "last:N" or comma-separated hashes.' },
      );
    }

    // Validate each hash format
    for (const hash of commitHashes) {
      if (!COMMIT_HASH_PATTERN.test(hash)) {
        return createErrorResponse(
          'Invalid commit hash',
          `Invalid hash format: ${hash}`,
          { hint: 'Expected git SHA (4-40 hex chars) or HEAD reference.' },
        );
      }
    }

    context.logger.info(`Will evaluate ${commitHashes.length} commits: ${commitHashes.map((h) => h.substring(0, 7)).join(', ')}`);

    // ========================================================================
    // STEP 3: Evaluate Each Commit
    // ========================================================================
    context.logger.info('Step 3: Starting batch evaluation...');

    interface CommitResult {
      commit_hash: string;
      short_hash: string;
      status: 'success' | 'failed';
      author?: string;
      message?: string;
      metrics?: Record<string, number>;
      savedTo?: string;
      error?: string;
    }

    const results: CommitResult[] = [];
    let successful = 0;
    let failed = 0;

    // Create evaluation tasks with controlled parallelism (max 10 concurrent)
    context.logger.info(`Starting parallel evaluation of ${commitHashes.length} commits (max ${MAX_PARALLEL_EXECUTIONS} concurrent)...`);

    const limit = pLimit(MAX_PARALLEL_EXECUTIONS);

    const evaluationTasks = commitHashes.map((hash, i) => limit(async (): Promise<CommitResult> => {
      context.logger.info(`[${i + 1}/${commitHashes.length}] Evaluating ${hash.substring(0, 7)}...`);

      try {
        // Call the existing evaluate_commit handler
        const evalResult = await handleEvaluateCommit(
          {
            commit_hash: hash,
            repo_path: projectPath,
            depth,
            provider,
            api_key,
            model,
            save,
          },
          context,
        );

        // Parse the result
        const resultText = evalResult.content[0]?.type === 'text' ? evalResult.content[0].text : '{}';
        const resultData = JSON.parse(resultText || '{}') as Record<string, unknown>;

        if (evalResult.isError || resultData.error) {
          return {
            commit_hash: hash,
            short_hash: hash.substring(0, 7),
            status: 'failed',
            error: (resultData.message as string) || (resultData.error as string) || 'Unknown error',
          };
        } else {
          // Get commit metadata
          const showResult = spawnSync(
            'git',
            ['show', '--no-patch', '--format=%an|||%s', hash],
            { cwd: projectPath, encoding: 'utf-8' },
          );

          let author = 'Unknown';
          let message = '';
          if (showResult.status === 0 && showResult.stdout) {
            const [a, m] = showResult.stdout.trim().split('|||');
            author = a || 'Unknown';
            message = m || '';
          }

          return {
            commit_hash: (resultData.commit_hash as string) || hash,
            short_hash: ((resultData.commit_hash as string) || hash).substring(0, 7),
            status: 'success',
            author,
            message,
            metrics: resultData.metrics as Record<string, number>,
            savedTo: resultData.savedTo as string | undefined,
          };
        }
      } catch (evalError) {
        return {
          commit_hash: hash,
          short_hash: hash.substring(0, 7),
          status: 'failed',
          error: evalError instanceof Error ? evalError.message : String(evalError),
        };
      }
    }));

    // Execute all evaluations with concurrency limit and wait for all to complete
    const settledResults = await Promise.allSettled(evaluationTasks);

    // Process results
    for (const settled of settledResults) {
      if (settled.status === 'fulfilled') {
        const result = settled.value;
        results.push(result);
        if (result.status === 'success') {
          successful++;
        } else {
          failed++;
        }
      } else {
        // Promise rejected (unexpected error)
        failed++;
        results.push({
          commit_hash: 'unknown',
          short_hash: 'unknown',
          status: 'failed',
          error: settled.reason instanceof Error ? settled.reason.message : String(settled.reason),
        });
      }
    }

    // ========================================================================
    // STEP 4: Calculate Summary
    // ========================================================================
    context.logger.info('Step 4: Calculating summary...');

    const successfulResults = results.filter((r) => r.status === 'success' && r.metrics);
    const summary: Record<string, number> = {};

    if (successfulResults.length > 0) {
      // Collect all metric keys
      const metricKeys = new Set<string>();
      for (const r of successfulResults) {
        if (r.metrics) {
          Object.keys(r.metrics).forEach((k) => metricKeys.add(k));
        }
      }

      // Calculate averages
      for (const key of metricKeys) {
        const values = successfulResults
          .map((r) => r.metrics?.[key])
          .filter((v): v is number => typeof v === 'number');

        if (values.length > 0) {
          summary[`average${key.charAt(0).toUpperCase() + key.slice(1)}`] =
            Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100;
        }
      }
    }

    // ========================================================================
    // STEP 5: Build Response
    // ========================================================================
    const totalDurationMs = Date.now() - startTime;
    context.logger.info(`batch_evaluate completed in ${totalDurationMs}ms`);
    context.logger.info(`Results: ${successful} successful, ${failed} failed`);
    context.logger.info('=== batch_evaluate COMPLETE ===');

    const response = {
      success: true,
      total: commitHashes.length,
      successful,
      failed,
      results,
      summary: Object.keys(summary).length > 0 ? summary : null,
      timing: {
        totalDurationMs,
        averagePerCommitMs: Math.round(totalDurationMs / commitHashes.length),
      },
    };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    const totalDuration = Date.now() - startTime;
    context.logger.error(`batch_evaluate failed after ${totalDuration}ms: ${error}`);

    const classified = classifyError(error);
    return createErrorResponse(classified.type, classified.message, {
      ...classified.details,
      commits,
      durationMs: totalDuration,
      suggestion: classified.suggestion,
    });
  }
};

// ============================================================================
// COMPARISON TOOLS
// ============================================================================

/**
 * Metric direction - determines if higher or lower values are better
 */
const METRIC_DIRECTION: Record<string, 'higher' | 'lower'> = {
  codeQuality: 'higher',
  quality: 'higher',
  testCoverage: 'higher',
  functionalImpact: 'higher',
  complexity: 'lower',      // Lower complexity is better
  technicalDebt: 'lower',   // Lower debt is better
  codeComplexity: 'lower',  // Lower complexity is better
  technicalDebtHours: 'lower', // Lower debt hours is better
  commitScore: 'higher',
};

/**
 * Extract and aggregate metrics from all agents in an evaluation
 * Metrics are stored inside each agent, so we need to collect and average them
 */
function extractAggregatedMetrics(data: Record<string, unknown>): Record<string, number> {
  const agents = (data.agents as Array<Record<string, unknown>>) || [];
  const metricsCollector: Record<string, number[]> = {};

  // Collect all metrics from all agents
  for (const agent of agents) {
    const agentMetrics = (agent.metrics as Record<string, number>) || {};
    for (const [key, value] of Object.entries(agentMetrics)) {
      if (typeof value === 'number') {
        if (!metricsCollector[key]) metricsCollector[key] = [];
        metricsCollector[key].push(value);
      }
    }
  }

  // Average each metric
  const result: Record<string, number> = {};
  for (const [key, values] of Object.entries(metricsCollector)) {
    result[key] = Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100;
  }

  return result;
}

/**
 * Handler: compare_commits
 * Compare metrics between two commits to show improvement or regression
 */
export const handleCompareCommits: ContextualToolHandler = async (
  args,
  context,
): Promise<ToolResponse> => {
  const startTime = Date.now();
  context.logger.info('=== compare_commits START ===');

  const { commit_a, commit_b, repo_path } = args as {
    commit_a: string;
    commit_b: string;
    repo_path?: string;
  };

  const projectPath = repo_path || context.projectPath;
  const evalRoot = getEvaluationRoot(projectPath);

  context.logger.info(`Comparing commits: ${commit_a} vs ${commit_b}`);

  try {
    // ========================================================================
    // STEP 1: Input Validation
    // ========================================================================
    context.logger.info('Step 1: Validating inputs...');

    if (!commit_a || commit_a.trim().length === 0) {
      return createErrorResponse(
        'Validation failed',
        'commit_a is required',
        { hint: 'Provide the baseline commit hash.' },
      );
    }

    if (!commit_b || commit_b.trim().length === 0) {
      return createErrorResponse(
        'Validation failed',
        'commit_b is required',
        { hint: 'Provide the commit hash to compare against baseline.' },
      );
    }

    // Check for same commit
    if (commit_a.toLowerCase() === commit_b.toLowerCase()) {
      return createErrorResponse(
        'Invalid comparison',
        'Cannot compare a commit to itself',
        { hint: 'Provide two different commit hashes.' },
      );
    }

    // ========================================================================
    // STEP 2: Check evaluation directory exists
    // ========================================================================
    context.logger.info('Step 2: Checking evaluation directory...');

    if (!fs.existsSync(evalRoot)) {
      return createErrorResponse(
        'No evaluations found',
        'The .evaluated-commits directory does not exist.',
        {
          evaluationRoot: evalRoot,
          hint: 'Run: codewave evaluate <commit> --save to create evaluations first.',
        },
      );
    }

    // ========================================================================
    // STEP 3: Find evaluation directories for both commits
    // ========================================================================
    context.logger.info(`Step 3: Finding evaluation directories...`);

    // Find commit_a with exact match priority
    const resultA = findEvaluationDirectory(evalRoot, commit_a);
    if (!resultA.found) {
      if (resultA.error === 'not_found') {
        return createErrorResponse(
          'Evaluation not found',
          `No evaluation found for commit '${commit_a}'.`,
          {
            commit: commit_a,
            hint: `Run: codewave evaluate ${commit_a} --save to evaluate this commit first.`,
          },
        );
      }
      // resultA.error === 'ambiguous'
      return createErrorResponse(
        'Ambiguous commit hash',
        `Multiple evaluations match '${commit_a}'.`,
        {
          commit: commit_a,
          matchingCommits: resultA.matches,
          hint: 'Provide a longer commit hash to uniquely identify the evaluation.',
        },
      );
    }

    // Find commit_b with exact match priority
    const resultB = findEvaluationDirectory(evalRoot, commit_b);
    if (!resultB.found) {
      if (resultB.error === 'not_found') {
        return createErrorResponse(
          'Evaluation not found',
          `No evaluation found for commit '${commit_b}'.`,
          {
            commit: commit_b,
            hint: `Run: codewave evaluate ${commit_b} --save to evaluate this commit first.`,
          },
        );
      }
      // resultB.error === 'ambiguous'
      return createErrorResponse(
        'Ambiguous commit hash',
        `Multiple evaluations match '${commit_b}'.`,
        {
          commit: commit_b,
          matchingCommits: resultB.matches,
          hint: 'Provide a longer commit hash to uniquely identify the evaluation.',
        },
      );
    }

    const dirA = resultA.dir;
    const dirB = resultB.dir;

    // Check if same evaluation (after resolving)
    if (dirA === dirB) {
      return createErrorResponse(
        'Invalid comparison',
        'Both hashes resolve to the same commit.',
        { resolvedHash: dirA, hint: 'Provide two different commits.' },
      );
    }

    // ========================================================================
    // STEP 4: Load results.json for both commits
    // ========================================================================
    context.logger.info('Step 4: Loading evaluation results...');

    const resultsPathA = path.join(evalRoot, dirA, 'results.json');
    const resultsPathB = path.join(evalRoot, dirB, 'results.json');

    if (!fs.existsSync(resultsPathA)) {
      return createErrorResponse(
        'Results file missing',
        `Evaluation directory exists but results.json is missing for commit_a.`,
        { commit: dirA, hint: `Re-run: codewave evaluate ${commit_a} --save` },
      );
    }

    if (!fs.existsSync(resultsPathB)) {
      return createErrorResponse(
        'Results file missing',
        `Evaluation directory exists but results.json is missing for commit_b.`,
        { commit: dirB, hint: `Re-run: codewave evaluate ${commit_b} --save` },
      );
    }

    let dataA: Record<string, unknown>;
    let dataB: Record<string, unknown>;

    try {
      dataA = JSON.parse(fs.readFileSync(resultsPathA, 'utf-8'));
    } catch (parseError) {
      return createErrorResponse(
        'Results file corrupted',
        'Failed to parse results.json for commit_a.',
        { commit: dirA, hint: `Re-run: codewave evaluate ${commit_a} --save` },
      );
    }

    try {
      dataB = JSON.parse(fs.readFileSync(resultsPathB, 'utf-8'));
    } catch (parseError) {
      return createErrorResponse(
        'Results file corrupted',
        'Failed to parse results.json for commit_b.',
        { commit: dirB, hint: `Re-run: codewave evaluate ${commit_b} --save` },
      );
    }

    // ========================================================================
    // STEP 5: Extract metadata and metrics
    // ========================================================================
    context.logger.info('Step 5: Extracting metrics...');

    const metadataA = dataA.metadata as Record<string, unknown> || {};
    const metadataB = dataB.metadata as Record<string, unknown> || {};
    // Extract and aggregate metrics from all agents (metrics are stored per-agent, not at top level)
    const metricsA = extractAggregatedMetrics(dataA);
    const metricsB = extractAggregatedMetrics(dataB);

    // Build commit info objects
    const commitInfoA = {
      hash: dirA,
      shortHash: dirA.substring(0, 7),
      author: (metadataA.commitAuthor as string) || 'Unknown',
      message: (metadataA.commitMessage as string) || '',
      date: (metadataA.commitDate as string) || '',
    };

    const commitInfoB = {
      hash: dirB,
      shortHash: dirB.substring(0, 7),
      author: (metadataB.commitAuthor as string) || 'Unknown',
      message: (metadataB.commitMessage as string) || '',
      date: (metadataB.commitDate as string) || '',
    };

    // ========================================================================
    // STEP 6: Calculate comparison
    // ========================================================================
    context.logger.info('Step 6: Calculating comparison...');

    // Get all metric keys from both
    const allMetricKeys = new Set([...Object.keys(metricsA), ...Object.keys(metricsB)]);

    const comparison: Record<string, {
      before: number | null;
      after: number | null;
      diff: number | null;
      percentChange: number | null;
      trend: 'improved' | 'regressed' | 'unchanged' | 'unknown';
    }> = {};

    const improved: string[] = [];
    const regressed: string[] = [];
    const unchanged: string[] = [];

    for (const key of allMetricKeys) {
      const before = metricsA[key] ?? null;
      const after = metricsB[key] ?? null;

      if (before === null || after === null) {
        comparison[key] = {
          before,
          after,
          diff: null,
          percentChange: null,
          trend: 'unknown',
        };
        continue;
      }

      const diff = Math.round((after - before) * 100) / 100;
      const percentChange = before !== 0
        ? Math.round(((after - before) / before) * 1000) / 10
        : null;

      // Determine trend based on metric direction
      const direction = METRIC_DIRECTION[key] || 'higher';
      let trend: 'improved' | 'regressed' | 'unchanged';

      if (Math.abs(diff) < 0.5) {
        trend = 'unchanged';
        unchanged.push(key);
      } else if (direction === 'higher') {
        trend = diff > 0 ? 'improved' : 'regressed';
        (diff > 0 ? improved : regressed).push(key);
      } else {
        // Lower is better
        trend = diff < 0 ? 'improved' : 'regressed';
        (diff < 0 ? improved : regressed).push(key);
      }

      comparison[key] = {
        before,
        after,
        diff,
        percentChange,
        trend,
      };
    }

    // Determine overall trend
    let overallTrend: 'improved' | 'regressed' | 'mixed' | 'unchanged';
    if (improved.length > 0 && regressed.length === 0) {
      overallTrend = 'improved';
    } else if (regressed.length > 0 && improved.length === 0) {
      overallTrend = 'regressed';
    } else if (improved.length > 0 && regressed.length > 0) {
      overallTrend = 'mixed';
    } else {
      overallTrend = 'unchanged';
    }

    // ========================================================================
    // STEP 7: Build response
    // ========================================================================
    const durationMs = Date.now() - startTime;
    context.logger.info(`compare_commits completed in ${durationMs}ms`);
    context.logger.info('=== compare_commits COMPLETE ===');

    const response = {
      success: true,
      commit_a: commitInfoA,
      commit_b: commitInfoB,
      comparison,
      summary: {
        improved,
        regressed,
        unchanged,
        overallTrend,
      },
      timing: { durationMs },
    };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    const durationMs = Date.now() - startTime;
    context.logger.error(`compare_commits failed after ${durationMs}ms: ${error}`);

    return createErrorResponse(
      'Comparison failed',
      error instanceof Error ? error.message : String(error),
      {
        commit_a,
        commit_b,
        hint: 'An unexpected error occurred while comparing commits.',
      },
    );
  }
};

// ============================================================================
// TEAM ANALYTICS TOOLS
// ============================================================================

const DEFAULT_TEAM_STATS_LIMIT = 10;

/**
 * Handler: get_team_stats
 * Get aggregated code quality statistics for all authors in a repository
 */
export const handleGetTeamStats: ContextualToolHandler = async (
  args,
  context,
): Promise<ToolResponse> => {
  const startTime = Date.now();
  context.logger.info('=== get_team_stats START ===');

  const { repo_path, since, limit } = args as {
    repo_path?: string;
    since?: string;
    limit?: number;
  };

  const projectPath = repo_path || context.projectPath;
  const evalRoot = getEvaluationRoot(projectPath);
  const effectiveLimit = limit ?? DEFAULT_TEAM_STATS_LIMIT;

  context.logger.info(`Getting team stats from: ${evalRoot}`);
  context.logger.info(`Filters: since=${since || 'none'}, limit=${effectiveLimit}`);

  // Validate limit range
  if (limit !== undefined) {
    if (limit < 1) {
      return createErrorResponse(
        'Validation failed',
        'limit must be at least 1',
        { value: limit, hint: 'Default is 10 if not specified.' },
      );
    }
    if (limit > MAX_EVALUATION_LIMIT) {
      return createErrorResponse(
        'Validation failed',
        `limit cannot exceed ${MAX_EVALUATION_LIMIT}`,
        { value: limit, hint: `Maximum allowed is ${MAX_EVALUATION_LIMIT} authors.` },
      );
    }
  }

  try {
    // ========================================================================
    // STEP 1: Check evaluation directory exists
    // ========================================================================
    context.logger.info('Step 1: Checking evaluation directory...');

    if (!fs.existsSync(evalRoot)) {
      return createErrorResponse(
        'No evaluations found',
        'The .evaluated-commits directory does not exist.',
        {
          evaluationRoot: evalRoot,
          hint: 'Run: codewave evaluate HEAD --save to create evaluations first.',
        },
      );
    }

    // ========================================================================
    // STEP 2: Scan all evaluations and group by author
    // ========================================================================
    context.logger.info('Step 2: Scanning evaluations...');

    // Parse since date if provided
    let sinceDate: Date | undefined;
    if (since) {
      sinceDate = new Date(since);
      if (isNaN(sinceDate.getTime())) {
        return createErrorResponse(
          'Invalid date format',
          `Could not parse date: ${since}`,
          { hint: 'Use ISO format: 2024-01-01' },
        );
      }
    }

    // Group evaluations by author
    const authorData: Map<string, {
      commits: Array<{
        hash: string;
        message: string;
        date: string;
        metrics: Record<string, number>;
      }>;
    }> = new Map();

    const dirs = fs.readdirSync(evalRoot).filter((d) => {
      const fullPath = path.join(evalRoot, d);
      return fs.statSync(fullPath).isDirectory() && !d.startsWith('.');
    });

    let totalEvaluations = 0;
    const allDates: Date[] = [];

    for (const dir of dirs) {
      const resultsPath = path.join(evalRoot, dir, 'results.json');
      if (!fs.existsSync(resultsPath)) continue;

      try {
        const content = fs.readFileSync(resultsPath, 'utf-8');
        const data = JSON.parse(content) as Record<string, unknown>;

        const metadata = (data.metadata as Record<string, unknown>) || {};
        const author = (metadata.commitAuthor as string) || 'Unknown';
        const commitDate = (metadata.commitDate as string) || (data.timestamp as string) || '';
        const commitMessage = (metadata.commitMessage as string) || '';

        // Apply date filter
        if (sinceDate && commitDate) {
          const evalDate = new Date(commitDate);
          if (!isNaN(evalDate.getTime()) && evalDate < sinceDate) {
            continue; // Skip evaluations before the since date
          }
        }

        // Track dates
        if (commitDate) {
          const d = new Date(commitDate);
          if (!isNaN(d.getTime())) allDates.push(d);
        }

        // Extract aggregated metrics
        const metrics = extractAggregatedMetrics(data);

        // Add to author data
        if (!authorData.has(author)) {
          authorData.set(author, { commits: [] });
        }
        authorData.get(author)!.commits.push({
          hash: dir,
          message: commitMessage,
          date: commitDate,
          metrics,
        });

        totalEvaluations++;
      } catch {
        context.logger.warn(`Skipping malformed results.json in ${dir}`);
      }
    }

    context.logger.info(`Found ${totalEvaluations} evaluations from ${authorData.size} authors`);

    // ========================================================================
    // STEP 3: Calculate stats for each author
    // ========================================================================
    context.logger.info('Step 3: Calculating author stats...');

    interface AuthorStats {
      name: string;
      commitCount: number;
      averageMetrics: Record<string, number>;
      trend: 'improving' | 'declining' | 'stable' | 'insufficient_data';
    }

    const authorStats: AuthorStats[] = [];

    for (const [author, data] of authorData.entries()) {
      const commits = data.commits;
      const commitCount = commits.length;

      // Calculate average metrics
      const metricsCollector: Record<string, number[]> = {};
      for (const commit of commits) {
        for (const [key, value] of Object.entries(commit.metrics)) {
          if (typeof value === 'number') {
            if (!metricsCollector[key]) metricsCollector[key] = [];
            metricsCollector[key].push(value);
          }
        }
      }

      const averageMetrics: Record<string, number> = {};
      for (const [key, values] of Object.entries(metricsCollector)) {
        averageMetrics[key] = Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100;
      }

      // Calculate trend (compare first half to second half)
      let trend: 'improving' | 'declining' | 'stable' | 'insufficient_data' = 'insufficient_data';
      if (commitCount >= 4) {
        // Sort by date
        const sortedCommits = [...commits].sort((a, b) =>
          new Date(a.date).getTime() - new Date(b.date).getTime()
        );

        const half = Math.floor(sortedCommits.length / 2);
        const olderCommits = sortedCommits.slice(0, half);
        const recentCommits = sortedCommits.slice(half);

        // Calculate average codeQuality for each half
        const olderQuality = olderCommits
          .filter((c) => c.metrics.codeQuality !== undefined)
          .map((c) => c.metrics.codeQuality);
        const recentQuality = recentCommits
          .filter((c) => c.metrics.codeQuality !== undefined)
          .map((c) => c.metrics.codeQuality);

        if (olderQuality.length > 0 && recentQuality.length > 0) {
          const olderAvg = olderQuality.reduce((a, b) => a + b, 0) / olderQuality.length;
          const recentAvg = recentQuality.reduce((a, b) => a + b, 0) / recentQuality.length;

          if (recentAvg > olderAvg + 0.5) {
            trend = 'improving';
          } else if (recentAvg < olderAvg - 0.5) {
            trend = 'declining';
          } else {
            trend = 'stable';
          }
        }
      }

      authorStats.push({
        name: author,
        commitCount,
        averageMetrics,
        trend,
      });
    }

    // ========================================================================
    // STEP 4: Sort and limit
    // ========================================================================
    context.logger.info('Step 4: Sorting and limiting results...');

    // Sort by commit count descending
    authorStats.sort((a, b) => b.commitCount - a.commitCount);

    // Apply limit
    const limitedStats = authorStats.slice(0, effectiveLimit);

    // ========================================================================
    // STEP 5: Calculate team averages
    // ========================================================================
    context.logger.info('Step 5: Calculating team averages...');

    const teamMetricsCollector: Record<string, number[]> = {};
    for (const author of authorStats) {
      for (const [key, value] of Object.entries(author.averageMetrics)) {
        if (typeof value === 'number') {
          if (!teamMetricsCollector[key]) teamMetricsCollector[key] = [];
          teamMetricsCollector[key].push(value);
        }
      }
    }

    const teamAverages: Record<string, number> = {};
    for (const [key, values] of Object.entries(teamMetricsCollector)) {
      teamAverages[key] = Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100;
    }

    // ========================================================================
    // STEP 6: Calculate date range
    // ========================================================================
    let dateRange: { earliest: string; latest: string } | null = null;
    if (allDates.length > 0) {
      allDates.sort((a, b) => a.getTime() - b.getTime());
      dateRange = {
        earliest: allDates[0].toISOString().split('T')[0],
        latest: allDates[allDates.length - 1].toISOString().split('T')[0],
      };
    }

    // ========================================================================
    // STEP 7: Build response
    // ========================================================================
    const durationMs = Date.now() - startTime;
    context.logger.info(`get_team_stats completed in ${durationMs}ms`);
    context.logger.info('=== get_team_stats COMPLETE ===');

    const response = {
      success: true,
      totalAuthors: authorData.size,
      totalEvaluations,
      authors: limitedStats,
      teamAverages,
      dateRange,
      filters: {
        since: since || null,
        limit: effectiveLimit,
      },
      timing: { durationMs },
    };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    const durationMs = Date.now() - startTime;
    context.logger.error(`get_team_stats failed after ${durationMs}ms: ${error}`);

    return createErrorResponse(
      'Team stats failed',
      error instanceof Error ? error.message : String(error),
      {
        hint: 'An unexpected error occurred while aggregating team statistics.',
      },
    );
  }
};

// ============================================================================
// EXPORT TOOLS
// ============================================================================

/**
 * Handler: export_report
 * Export evaluation report to a file in HTML, Markdown, or JSON format
 */
export const handleExportReport: ContextualToolHandler = async (
  args,
  context,
): Promise<ToolResponse> => {
  const startTime = Date.now();
  context.logger.info('=== export_report START ===');

  const { commit_hash, output_path, format = 'html', repo_path } = args as {
    commit_hash: string;
    output_path: string;
    format?: 'html' | 'md' | 'json';
    repo_path?: string;
  };

  const projectPath = repo_path || context.projectPath;
  const evalRoot = getEvaluationRoot(projectPath);

  context.logger.info(`Exporting report for commit: ${commit_hash}`);
  context.logger.info(`Format: ${format}, output: ${output_path}`);

  try {
    // ========================================================================
    // STEP 1: Validate inputs
    // ========================================================================
    context.logger.info('Step 1: Validating inputs...');

  if (!commit_hash || commit_hash.trim().length === 0) {
    return createErrorResponse(
      'Validation failed',
      'commit_hash is required',
      { hint: 'Provide a commit hash to export. Use list_evaluations to find available commits.' },
    );
  }

  if (!output_path || output_path.trim().length === 0) {
    return createErrorResponse(
      'Validation failed',
      'output_path is required',
      { hint: 'Provide a file path where the report will be saved.' },
    );
  }

  if (format && !VALID_EXPORT_FORMATS.includes(format as typeof VALID_EXPORT_FORMATS[number])) {
    return createErrorResponse(
      'Validation failed',
      `Invalid format value. Must be one of: ${VALID_EXPORT_FORMATS.join(', ')}`,
      { value: format, hint: 'Use "html" (default), "md" (markdown), or "json".' },
    );
  }

  // Validate file extension matches format
  const fileExt = path.extname(output_path).toLowerCase().slice(1); // Remove leading dot
  const expectedExtensions: Record<string, string[]> = {
    html: ['html', 'htm'],
    md: ['md', 'markdown'],
    json: ['json'],
  };
  const validExtensions = expectedExtensions[format] || [];

  if (fileExt && !validExtensions.includes(fileExt)) {
    return createErrorResponse(
      'File extension mismatch',
      `Output file extension (.${fileExt}) doesn't match format (${format}).`,
      {
        format,
        extension: fileExt,
        expectedExtensions: validExtensions,
        hint: `Use one of: ${validExtensions.map(e => '.' + e).join(', ')} for ${format} format.`,
      },
    );
  }

  // Validate output directory exists
  const outputDir = path.dirname(output_path);
  if (!fs.existsSync(outputDir)) {
    return createErrorResponse(
      'Output directory not found',
      `The directory "${outputDir}" does not exist.`,
      { hint: 'Create the directory first or provide a valid path.' },
    );
  }

  // ========================================================================
  // STEP 2: Find evaluation directory
  // ========================================================================
  context.logger.info('Step 2: Finding evaluation...');

  if (!fs.existsSync(evalRoot)) {
    return createErrorResponse(
      'No evaluations found',
      'The .evaluated-commits directory does not exist.',
      {
        evaluationRoot: evalRoot,
        hint: 'Run: codewave evaluate HEAD --save to create evaluations first.',
      },
    );
  }

  const result = findEvaluationDirectory(evalRoot, commit_hash);

  if (!result.found) {
    if (result.error === 'ambiguous') {
      return createErrorResponse(
        'Ambiguous commit hash',
        `Multiple commits match "${commit_hash}".`,
        {
          matches: result.matches?.map((m: string) => m.substring(0, 7)),
          hint: 'Provide more characters to uniquely identify the commit.',
        },
      );
    }
    return createErrorResponse(
      'Evaluation not found',
      `No evaluation found for commit "${commit_hash}".`,
      {
        hint: 'Use list_evaluations to see available commits, or run: codewave evaluate <hash> --save',
      },
    );
  }

  const targetDir = result.dir!;
  const resultsPath = path.join(evalRoot, targetDir, 'results.json');

  // ========================================================================
  // STEP 3: Load results.json
  // ========================================================================
  context.logger.info('Step 3: Loading evaluation data...');

  if (!fs.existsSync(resultsPath)) {
    return createErrorResponse(
      'Results file missing',
      'Evaluation directory exists but results.json is missing.',
      {
        commit_hash,
        directory: targetDir,
        hint: 'The evaluation may be incomplete. Re-run: codewave evaluate ' + commit_hash + ' --save',
      },
    );
  }

  let data: Record<string, unknown>;
  try {
    const content = fs.readFileSync(resultsPath, 'utf-8');
    data = JSON.parse(content);
  } catch (parseError) {
    return createErrorResponse(
      'Results file corrupted',
      'Failed to parse results.json.',
      {
        commit_hash,
        directory: targetDir,
        originalError: parseError instanceof Error ? parseError.message : String(parseError),
        hint: 'Re-run: codewave evaluate ' + commit_hash + ' --save',
      },
    );
  }

  // Extract data from results.json
  const metadata = (data.metadata as Record<string, unknown>) || {};
  const agents = (data.agents as AgentResult[]) || [];
  const developerOverview = (data.developerOverview as string) || '';

  // ========================================================================
  // STEP 4: Generate report based on format
  // ========================================================================
  context.logger.info(`Step 4: Generating ${format} report...`);

  let bytesWritten = 0;
  const resolvedOutputPath = path.resolve(output_path);

  try {
    switch (format) {
      case 'html': {
        generateEnhancedHtmlReport(agents, resolvedOutputPath, {
          commitHash: (metadata.commitHash as string) || targetDir,
          timestamp: (metadata.timestamp as string) || (data.timestamp as string) || new Date().toISOString(),
          commitAuthor: metadata.commitAuthor as string,
          commitMessage: metadata.commitMessage as string,
          commitDate: metadata.commitDate as string,
          developerOverview,
          filesChanged: metadata.filesChanged as number,
          insertions: metadata.insertions as number,
          deletions: metadata.deletions as number,
        });
        bytesWritten = fs.statSync(resolvedOutputPath).size;
        break;
      }

      case 'md': {
        generateConversationTranscript(agents, resolvedOutputPath, {
          commitHash: (metadata.commitHash as string) || targetDir,
          timestamp: (metadata.timestamp as string) || (data.timestamp as string) || new Date().toISOString(),
        });
        bytesWritten = fs.statSync(resolvedOutputPath).size;
        break;
      }

      case 'json': {
        const jsonContent = JSON.stringify(data, null, 2);
        fs.writeFileSync(resolvedOutputPath, jsonContent, 'utf-8');
        bytesWritten = Buffer.byteLength(jsonContent, 'utf-8');
        break;
      }
    }
  } catch (writeError) {
    return createErrorResponse(
      'Export failed',
      'Failed to write report to output path.',
      {
        output_path: resolvedOutputPath,
        format,
        originalError: writeError instanceof Error ? writeError.message : String(writeError),
        hint: 'Check file permissions and disk space.',
      },
    );
  }

  // ========================================================================
  // STEP 5: Return success
  // ========================================================================
  const durationMs = Date.now() - startTime;
  context.logger.info(`export_report completed in ${durationMs}ms`);
  context.logger.info('=== export_report COMPLETE ===');

  const response = {
    success: true,
    commit: {
      hash: targetDir,
      shortHash: targetDir.substring(0, 7),
      author: (metadata.commitAuthor as string) || 'Unknown',
      message: (metadata.commitMessage as string) || '',
    },
    export: {
      format,
      outputPath: resolvedOutputPath,
      bytesWritten,
      bytesHuman: bytesWritten > 1024 
        ? `${(bytesWritten / 1024).toFixed(1)} KB` 
        : `${bytesWritten} bytes`,
    },
    timing: { durationMs },
  };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    const durationMs = Date.now() - startTime;
    context.logger.error(`export_report failed after ${durationMs}ms: ${error}`);

    return createErrorResponse(
      'Export failed',
      error instanceof Error ? error.message : String(error),
      {
        commit_hash,
        output_path,
        format,
        hint: 'An unexpected error occurred during export.',
      },
    );
  }
};

// ============================================================================
// CONFIGURATION TOOLS
// ============================================================================

/**
 * Handler: check_config
 * Verifies CodeWave configuration exists and is valid
 */
export const handleCheckConfig: ContextualToolHandler = async (
  args,
  context,
): Promise<ToolResponse> => {
  const startTime = Date.now();
  context.logger.info('=== check_config START ===');

  const { repo_path } = args as { repo_path?: string };
  const projectPath = repo_path || context.projectPath;
  const configFilePath = path.join(projectPath, '.codewave.config.json');

  context.logger.info(`Checking config at: ${configFilePath}`);

  try {
    // Step 1: Check if config file exists
    if (!configExists(configFilePath)) {
      context.logger.info('Config file not found');
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                success: true,
                config: {
                  exists: false,
                  valid: false,
                  path: configFilePath,
                },
                hint: 'No .codewave.config.json found. Run: codewave config --init',
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    // Step 2: Try to load and parse config
    let config: AppConfig | null;
    try {
      config = loadConfig(configFilePath);
    } catch (parseError) {
      if (parseError instanceof ConfigValidationError) {
        context.logger.error(`Config validation error: ${parseError}`);
        return createStaticAnalysisConfigValidationResponse(configFilePath, parseError);
      }

      context.logger.error(`Config parse error: ${parseError}`);
      return createErrorResponse(
        'Invalid configuration',
        'Config file exists but has invalid JSON syntax.',
        {
          path: configFilePath,
          originalError: parseError instanceof Error ? parseError.message : String(parseError),
          hint: 'Check the config file for JSON syntax errors (missing commas, brackets, etc.)',
        },
      );
    }

    if (!config) {
      return createErrorResponse(
        'Configuration load failed',
        'Config file exists but could not be loaded.',
        {
          path: configFilePath,
          hint: 'Ensure the config file is valid JSON and follows the expected schema.',
        },
      );
    }

    // Step 3: Verify API key is configured for the active provider
    const activeProvider = config.llm.provider;
    const activeApiKey = config.apiKeys[activeProvider];
    const apiKeyLower = activeApiKey?.toLowerCase() || '';
    const apiKeyConfigured = !!(activeApiKey && activeApiKey.length > 0 && !apiKeyLower.includes('your_') && !apiKeyLower.includes('xxx') && !apiKeyLower.includes('placeholder'));

    // Step 4: Build response
    const durationMs = Date.now() - startTime;
    context.logger.info(`Config check completed in ${durationMs}ms`);
    context.logger.info('=== check_config COMPLETE ===');

    const response = {
      success: true,
      config: {
        exists: true,
        valid: true,
        path: configFilePath,
        provider: activeProvider,
        model: config.llm.model,
        enabledAgents: config.agents.enabled,
        apiKeyConfigured,
        depthMode: config.agents.depthMode || 'normal',
        temperature: config.llm.temperature,
        maxTokens: config.llm.maxTokens,
      },
      timing: { durationMs },
    };

    // Add warning if API key not configured
    if (!apiKeyConfigured) {
      (response as Record<string, unknown>).warning = `No valid API key found for provider '${activeProvider}'. Add it to apiKeys.${activeProvider} in your config.`;
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    context.logger.error(`check_config failed: ${error}`);
    return createErrorResponse(
      'Configuration check failed',
      error instanceof Error ? error.message : String(error),
      {
        path: configFilePath,
        hint: 'An unexpected error occurred while checking the configuration.',
      },
    );
  }
};

// ============================================================================
// REPORT & DATA RETRIEVAL TOOLS
// ============================================================================

/**
 * Handler: list_evaluations
 * Lists all commit evaluations from .evaluated-commits folder
 */
export const handleListEvaluations: ContextualToolHandler = async (
  args,
  context,
): Promise<ToolResponse> => {
  const startTime = Date.now();
  context.logger.info('=== list_evaluations START ===');

  const { repo_path, author, since, limit } = args as {
    repo_path?: string;
    author?: string;
    since?: string;
    limit?: number;
  };

  const projectPath = repo_path || context.projectPath;
  const evalRoot = getEvaluationRoot(projectPath);

  // Apply limit constraints
  const requestedLimit = limit ?? DEFAULT_EVALUATION_LIMIT;
  const effectiveLimit = Math.min(Math.max(1, requestedLimit), MAX_EVALUATION_LIMIT);

  context.logger.info(`Listing evaluations from: ${evalRoot}`);
  context.logger.info(`Filters: author=${author || 'none'}, since=${since || 'none'}, limit=${effectiveLimit}`);

  try {
    // Step 1: Check if evaluation directory exists
    if (!fs.existsSync(evalRoot)) {
      context.logger.info('Evaluation directory not found');
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                success: true,
                evaluationRoot: evalRoot,
                total: 0,
                returned: 0,
                filters: { author, since, limit: effectiveLimit },
                evaluations: [],
                hint: 'No evaluations found. Run: codewave evaluate HEAD',
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    // Step 2: Try to read index.json first (fast path)
    const indexJsonPath = path.join(evalRoot, 'index.json');
    let evaluations: Array<{
      commitHash: string;
      shortHash: string;
      author: string;
      message: string;
      date: string;
      directory: string;
      evaluatedAt: string;
      metrics?: Record<string, number>;
    }> = [];

    if (fs.existsSync(indexJsonPath)) {
      context.logger.info('Reading from index.json (fast path)');
      try {
        const indexContent = fs.readFileSync(indexJsonPath, 'utf-8');
        const indexData = JSON.parse(indexContent) as Array<{
          directory: string;
          commitHash: string;
          commitAuthor: string;
          commitMessage: string;
          commitDate: string;
          lastEvaluated: string;
          metrics?: Record<string, number>;
        }>;

        evaluations = indexData.map((item) => ({
          commitHash: item.commitHash || item.directory,
          shortHash: (item.commitHash || item.directory).substring(0, 7),
          author: item.commitAuthor || 'Unknown',
          message: item.commitMessage || '',
          date: item.commitDate || '',
          directory: item.directory,
          evaluatedAt: item.lastEvaluated || '',
          metrics: item.metrics,
        }));
      } catch (parseError) {
        context.logger.warn(`Failed to parse index.json, falling back to directory scan: ${parseError}`);
      }
    }

    // Step 3: If no index.json or parsing failed, scan directories
    if (evaluations.length === 0) {
      context.logger.info('Scanning directories for results.json files');
      const dirs = fs.readdirSync(evalRoot);

      for (const dir of dirs) {
        const resultsPath = path.join(evalRoot, dir, 'results.json');
        if (!fs.existsSync(resultsPath)) continue;

        try {
          const content = fs.readFileSync(resultsPath, 'utf-8');
          const data = JSON.parse(content);

          evaluations.push({
            commitHash: data.metadata?.commitHash || dir,
            shortHash: (data.metadata?.commitHash || dir).substring(0, 7),
            author: data.metadata?.commitAuthor || 'Unknown',
            message: data.metadata?.commitMessage || '',
            date: data.metadata?.commitDate || data.timestamp || '',
            directory: dir,
            evaluatedAt: data.timestamp || '',
            metrics: data.metrics,
          });
        } catch {
          // Skip malformed files
          context.logger.warn(`Skipping malformed results.json in ${dir}`);
        }
      }
    }

    const totalBeforeFilter = evaluations.length;
    context.logger.info(`Found ${totalBeforeFilter} total evaluations`);

    // Step 4: Apply filters
    let filtered = evaluations;

    // Filter by author (case-insensitive partial match)
    if (author) {
      const authorLower = author.toLowerCase();
      filtered = filtered.filter((e) => e.author.toLowerCase().includes(authorLower));
      context.logger.info(`After author filter: ${filtered.length} evaluations`);
    }

    // Filter by date
    if (since) {
      const sinceDate = new Date(since);
      if (!isNaN(sinceDate.getTime())) {
        filtered = filtered.filter((e) => {
          const evalDate = new Date(e.date || e.evaluatedAt);
          return !isNaN(evalDate.getTime()) && evalDate >= sinceDate;
        });
        context.logger.info(`After date filter: ${filtered.length} evaluations`);
      } else {
        context.logger.warn(`Invalid date format for 'since': ${since}`);
      }
    }

    // Step 5: Sort by commit date descending
    filtered.sort((a, b) => {
      const dateA = new Date(a.date || a.evaluatedAt);
      const dateB = new Date(b.date || b.evaluatedAt);
      return dateB.getTime() - dateA.getTime();
    });

    // Step 6: Apply limit
    const totalAfterFilter = filtered.length;
    const limitedResults = filtered.slice(0, effectiveLimit);

    // Step 7: Build response
    const durationMs = Date.now() - startTime;
    context.logger.info(`list_evaluations completed in ${durationMs}ms`);
    context.logger.info('=== list_evaluations COMPLETE ===');

    const response = {
      success: true,
      evaluationRoot: evalRoot,
      total: totalAfterFilter,
      returned: limitedResults.length,
      filters: {
        author: author || null,
        since: since || null,
        limit: effectiveLimit,
      },
      evaluations: limitedResults,
      timing: { durationMs },
    };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    context.logger.error(`list_evaluations failed: ${error}`);
    return createErrorResponse(
      'Failed to list evaluations',
      error instanceof Error ? error.message : String(error),
      {
        evaluationRoot: evalRoot,
        hint: 'An unexpected error occurred while listing evaluations.',
      },
    );
  }
};

/**
 * Handler: get_report
 * Retrieves detailed evaluation report for a specific commit
 */
export const handleGetReport: ContextualToolHandler = async (
  args,
  context,
): Promise<ToolResponse> => {
  const startTime = Date.now();
  context.logger.info('=== get_report START ===');

  const { commit_hash, repo_path, format = 'summary' } = args as {
    commit_hash: string;
    repo_path?: string;
    format?: 'full' | 'summary' | 'metrics_only';
  };

  const projectPath = repo_path || context.projectPath;
  const evalRoot = getEvaluationRoot(projectPath);

  context.logger.info(`Getting report for commit: ${commit_hash}`);
  context.logger.info(`Format: ${format}, evalRoot: ${evalRoot}`);

  // Validate commit_hash
  if (!commit_hash || commit_hash.trim().length === 0) {
    return createErrorResponse(
      'Validation failed',
      'commit_hash is required',
      { hint: 'Provide a commit hash to retrieve the report for. Use list_evaluations to find available commits.' },
    );
  }

  // Validate format
  if (format && !VALID_FORMATS.includes(format as typeof VALID_FORMATS[number])) {
    return createErrorResponse(
      'Validation failed',
      `Invalid format value. Must be one of: ${VALID_FORMATS.join(', ')}`,
      { value: format, hint: 'Use "summary" (default), "full", or "metrics_only".' },
    );
  }

  try {
    // Step 1: Check if evaluation directory exists
    if (!fs.existsSync(evalRoot)) {
      return createErrorResponse(
        'No evaluations found',
        'The .evaluated-commits directory does not exist.',
        {
          evaluationRoot: evalRoot,
          hint: 'Run: codewave evaluate HEAD to create your first evaluation.',
        },
      );
    }

    // Step 2: Find matching directory with exact match priority
    const result = findEvaluationDirectory(evalRoot, commit_hash);

    if (!result.found) {
      if (result.error === 'not_found') {
        context.logger.info(`No evaluation found for commit: ${commit_hash}`);
        return createErrorResponse(
          'Evaluation not found',
          `No evaluation found for commit '${commit_hash}'.`,
          {
            commit_hash,
            hint: 'Run: codewave evaluate ' + commit_hash + ' to evaluate this commit, or use list_evaluations to see available reports.',
          },
        );
      }
      // result.error === 'ambiguous'
      context.logger.warn(`Ambiguous hash: ${commit_hash} matches multiple directories`);
      return createErrorResponse(
        'Ambiguous commit hash',
        `Multiple evaluations match '${commit_hash}'. Provide more characters.`,
        {
          commit_hash,
          matchingCommits: result.matches,
          hint: 'Use a longer commit hash to uniquely identify the evaluation.',
        },
      );
    }

    const targetDir = result.dir;
    const resultsPath = path.join(evalRoot, targetDir, 'results.json');

    // Step 3: Read results.json
    if (!fs.existsSync(resultsPath)) {
      return createErrorResponse(
        'Results file missing',
        `Evaluation directory exists but results.json is missing.`,
        {
          commit_hash,
          directory: targetDir,
          hint: 'The evaluation may be incomplete. Re-run: codewave evaluate ' + commit_hash,
        },
      );
    }

    let data: Record<string, unknown>;
    try {
      const content = fs.readFileSync(resultsPath, 'utf-8');
      data = JSON.parse(content);
    } catch (parseError) {
      return createErrorResponse(
        'Results file corrupted',
        'Failed to parse results.json.',
        {
          commit_hash,
          directory: targetDir,
          originalError: parseError instanceof Error ? parseError.message : String(parseError),
          hint: 'Re-run: codewave evaluate ' + commit_hash,
        },
      );
    }

    // Step 4: Extract data based on format
    const metadata = data.metadata as Record<string, unknown> || {};
    const metrics = data.metrics as Record<string, number> || {};
    const agentResults = data.agentResults as Array<Record<string, unknown>> || [];
    const developerOverview = data.developerOverview as string || '';

    // Extract commit hash info (used in all format responses)
    const fullHash = (metadata.commitHash as string) || targetDir;
    const shortHash = fullHash.substring(0, 7);

    // Extract top concerns from agent results
    const topConcerns: string[] = [];
    for (const agent of agentResults) {
      const concerns = agent.concerns as string[] || [];
      topConcerns.push(...concerns.slice(0, 2));
    }

    const durationMs = Date.now() - startTime;
    context.logger.info(`get_report completed in ${durationMs}ms`);
    context.logger.info('=== get_report COMPLETE ===');

    // Build response based on format
    let response: Record<string, unknown>;

    if (format === 'metrics_only') {
      response = {
        success: true,
        commitHash: fullHash,
        shortHash,
        metrics,
        timing: { durationMs },
      };
    } else if (format === 'summary') {
      response = {
        success: true,
        commitHash: fullHash,
        shortHash,
        author: metadata.commitAuthor || 'Unknown',
        message: metadata.commitMessage || '',
        date: metadata.commitDate || '',
        metrics,
        developerOverview: developerOverview || null,
        topConcerns: topConcerns.slice(0, 5),
        agentCount: agentResults.length,
        evaluatedAt: data.timestamp || '',
        timing: { durationMs },
      };
    } else {
      // format === 'full'
      response = {
        success: true,
        commitHash: fullHash,
        shortHash,
        author: metadata.commitAuthor || 'Unknown',
        message: metadata.commitMessage || '',
        date: metadata.commitDate || '',
        metrics,
        developerOverview: developerOverview || null,
        topConcerns,
        agentCount: agentResults.length,
        agentResults: agentResults.map((agent) => ({
          agentName: agent.agentName || agent.agentRole,
          summary: agent.summary,
          concerns: agent.concerns || [],
          metrics: agent.metrics || {},
        })),
        evaluatedAt: data.timestamp || '',
        directory: targetDir,
        timing: { durationMs },
      };
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    context.logger.error(`get_report failed: ${error}`);
    return createErrorResponse(
      'Failed to get report',
      error instanceof Error ? error.message : String(error),
      {
        commit_hash,
        hint: 'An unexpected error occurred while retrieving the report.',
      },
    );
  }
};

// ============================================================================
// ANALYTICS TOOLS
// ============================================================================

/**
 * Handler: get_author_stats
 * Get aggregated code quality statistics for a developer
 */
export const handleGetAuthorStats: ContextualToolHandler = async (
  args,
  context,
): Promise<ToolResponse> => {
  const startTime = Date.now();
  context.logger.info('=== get_author_stats START ===');

  const { author, repo_path, since, limit } = args as {
    author: string;
    repo_path?: string;
    since?: string;
    limit?: number;
  };

  const projectPath = repo_path || context.projectPath;
  const evalRoot = getEvaluationRoot(projectPath);

  // Apply limit
  const effectiveLimit = limit ?? DEFAULT_AUTHOR_STATS_LIMIT;

  context.logger.info(`Getting stats for author: ${author}`);
  context.logger.info(`evalRoot: ${evalRoot}, since: ${since || 'none'}, limit: ${effectiveLimit}`);

  // Validate author parameter
  if (!author || author.trim().length === 0) {
    return createErrorResponse(
      'Validation failed',
      'author is required',
      { hint: 'Provide an author name. Use list_evaluations to see available authors.' },
    );
  }

  try {
    // Step 1: Check if evaluation directory exists
    if (!fs.existsSync(evalRoot)) {
      return createErrorResponse(
        'No evaluations found',
        'The .evaluated-commits directory does not exist.',
        {
          evaluationRoot: evalRoot,
          hint: 'Run: codewave evaluate HEAD to create your first evaluation.',
        },
      );
    }

    // Step 2: Aggregate author stats
    const sinceDate = since ? new Date(since) : undefined;
    if (since && sinceDate && isNaN(sinceDate.getTime())) {
      return createErrorResponse(
        'Invalid date format',
        `Could not parse date: ${since}`,
        { hint: 'Use ISO format: 2024-01-01' },
      );
    }

    context.logger.info('Aggregating author stats...');
    const authorData = await AuthorStatsAggregatorService.aggregateAuthorStats(evalRoot, {
      targetAuthor: author,
      sinceDate,
      countLimit: effectiveLimit,
    });

    // Step 3: Check if author found
    if (authorData.size === 0) {
      context.logger.info(`No evaluations found for author: ${author}`);
      return createErrorResponse(
        'Author not found',
        `No evaluations found for author '${author}'.`,
        {
          author,
          hint: 'Check spelling (partial match is supported) or use list_evaluations to see available authors.',
        },
      );
    }

    // Step 4: Get the matched author name and evaluations
    // Since we use partial match, get the actual author name from the map
    const matchedAuthors = Array.from(authorData.keys());
    const matchedAuthor = matchedAuthors[0];
    const evaluations = authorData.get(matchedAuthor) || [];

    if (evaluations.length === 0) {
      return createErrorResponse(
        'No evaluations found',
        `Author '${matchedAuthor}' found but has no evaluations.`,
        { hint: 'The author may have been filtered out by date. Try without the since parameter.' },
      );
    }

    context.logger.info(`Found ${evaluations.length} evaluations for ${matchedAuthor}`);

    // Step 5: Analyze author
    const analysis = AuthorStatsAggregatorService.analyzeAuthor(evaluations);

    // Step 6: Calculate date range
    const dates = evaluations
      .map((e: Record<string, unknown>) => new Date((e.metadata as Record<string, string>)?.commitDate || (e.timestamp as string)))
      .filter((d: Date) => !isNaN(d.getTime()))
      .sort((a: Date, b: Date) => a.getTime() - b.getTime());

    const dateRange = dates.length > 0 ? {
      earliest: dates[0].toISOString().split('T')[0],
      latest: dates[dates.length - 1].toISOString().split('T')[0],
    } : null;

    // Step 7: Calculate trend (compare recent vs older commits)
    let trend: 'improving' | 'declining' | 'stable' = 'stable';
    if (evaluations.length >= 4) {
      const half = Math.floor(evaluations.length / 2);
      const recentEvals = evaluations.slice(0, half);
      const olderEvals = evaluations.slice(half);

      const recentStats = AuthorStatsAggregatorService.calculateAverageMetrics(recentEvals);
      const olderStats = AuthorStatsAggregatorService.calculateAverageMetrics(olderEvals);

      const recentScore = recentStats.commitScore || recentStats.quality;
      const olderScore = olderStats.commitScore || olderStats.quality;

      if (recentScore > olderScore + 0.5) {
        trend = 'improving';
      } else if (recentScore < olderScore - 0.5) {
        trend = 'declining';
      }
    }

    // Step 8: Build response
    const durationMs = Date.now() - startTime;
    context.logger.info(`get_author_stats completed in ${durationMs}ms`);
    context.logger.info('=== get_author_stats COMPLETE ===');

    const response = {
      success: true,
      author: matchedAuthor,
      commitsAnalyzed: evaluations.length,
      dateRange,
      stats: analysis.stats,
      strengths: analysis.strengths,
      weaknesses: analysis.weaknesses,
      trend,
      timing: { durationMs },
    };

    // Add note if multiple authors matched
    if (matchedAuthors.length > 1) {
      (response as Record<string, unknown>).note = `Multiple authors matched '${author}'. Showing results for '${matchedAuthor}'. Other matches: ${matchedAuthors.slice(1).join(', ')}`;
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    context.logger.error(`get_author_stats failed: ${error}`);
    return createErrorResponse(
      'Failed to get author stats',
      error instanceof Error ? error.message : String(error),
      {
        author,
        hint: 'An unexpected error occurred while aggregating author statistics.',
      },
    );
  }
};

// ============================================================================
// OKR GENERATION TOOLS
// ============================================================================

/**
 * Handler: generate_okr
 * Generate personalized OKRs and action plan for a developer using AI analysis
 */
export const handleGenerateOkr: ContextualToolHandler = async (
  args,
  context,
): Promise<ToolResponse> => {
  const startTime = Date.now();
  context.logger.info('=== generate_okr START ===');

  const { author, repo_path, since, save = true, provider, api_key, model } = args as {
    author: string;
    repo_path?: string;
    since?: string;
    save?: boolean;
    provider?: string;
    api_key?: string;
    model?: string;
  };

  const projectPath = repo_path || context.projectPath;
  const evalRoot = getEvaluationRoot(projectPath);
  const configFilePath = path.join(projectPath, '.codewave.config.json');

  context.logger.info(`Generating OKRs for author: ${author}`);
  context.logger.info(`evalRoot: ${evalRoot}, save: ${save}`);
  if (provider) {
    context.logger.info(`Inline config: provider=${provider}, model=${model}`);
  }

  // Validate author parameter
  if (!author || author.trim().length === 0) {
    return createErrorResponse(
      'Validation failed',
      'author is required',
      { hint: 'Provide an author name. Use list_evaluations to see available authors.' },
    );
  }

  try {
    // ========================================================================
    // STEP 1: Configuration Loading (reuse pattern from evaluate_commit)
    // ========================================================================
    context.logger.info('Step 1: Loading configuration...');
    let config: AppConfig;
    let configSource: 'inline' | 'file';

    const hasInlineConfig = provider && api_key && model;
    const hasConfigFile = configExists(configFilePath);

    // Validate inline config completeness
    const hasProvider = !!provider;
    const hasApiKey = !!api_key;
    const hasModel = !!model;
    const inlineParamCount = [hasProvider, hasApiKey, hasModel].filter(Boolean).length;

    if (inlineParamCount > 0 && inlineParamCount < 3) {
      const missing: string[] = [];
      if (!hasProvider) missing.push('provider');
      if (!hasApiKey) missing.push('api_key');
      if (!hasModel) missing.push('model');
      return createErrorResponse(
        'Incomplete inline config',
        `If using inline parameters, all three are required: provider, api_key, model. Missing: ${missing.join(', ')}`,
        { hint: 'Either provide all three inline parameters or use a .codewave.config.json file.' },
      );
    }

    if (hasInlineConfig) {
      configSource = 'inline';
      context.logger.info(`Using INLINE config: provider=${provider}, model=${model}`);
      config = buildInlineConfig(provider, api_key, model);
    } else if (hasConfigFile) {
      configSource = 'file';
      context.logger.info(`Using CONFIG FILE: ${configFilePath}`);

      let loadedConfig: AppConfig | null;
      try {
        loadedConfig = loadConfig(configFilePath);
      } catch (configError) {
        if (configError instanceof ConfigValidationError) {
          context.logger.error(`Config validation error: ${configError.message}`);
          return createStaticAnalysisConfigValidationResponse(configFilePath, configError);
        }

        context.logger.error(`Config parse/load error: ${configError}`);
        return createErrorResponse(
          'Configuration load failed',
          'Failed to load .codewave.config.json. Please check the file format.',
          {
            configPath: configFilePath,
            originalError:
              configError instanceof Error ? configError.message : String(configError),
            hint: 'Ensure the config file is valid JSON and follows the expected schema.',
          }
        );
      }

      if (!loadedConfig) {
        return createErrorResponse(
          'Configuration load failed',
          'Failed to load .codewave.config.json. Please check the file format.',
          {
            configPath: configFilePath,
            hint: 'Ensure the config file is valid JSON and follows the expected schema.',
          },
        );
      }
      config = loadedConfig;
    } else {
      return createErrorResponse(
        'Configuration required',
        'No .codewave.config.json found and no inline config provided.',
        {
          projectPath,
          hint: 'Either create a config file with "codewave config --init" or provide provider, api_key, and model parameters.',
        },
      );
    }

    // ========================================================================
    // STEP 2: API Key Verification
    // ========================================================================
    context.logger.info('Step 2: Verifying API key...');
    const activeProvider = config.llm.provider;
    const activeApiKey = config.apiKeys[activeProvider];

    if (!activeApiKey) {
      return createErrorResponse(
        'API key not configured',
        `No API key found for provider: ${activeProvider}`,
        {
          provider: activeProvider,
          configSource,
          hint: configSource === 'file'
            ? `Add the API key to your .codewave.config.json under apiKeys.${activeProvider}`
            : 'Provide a valid api_key parameter.',
        },
      );
    }
    context.logger.info(`API key verified for provider: ${activeProvider}`);

    // ========================================================================
    // STEP 3: Check evaluation directory exists
    // ========================================================================
    if (!fs.existsSync(evalRoot)) {
      return createErrorResponse(
        'No evaluations found',
        'The .evaluated-commits directory does not exist.',
        {
          evaluationRoot: evalRoot,
          hint: 'Run: codewave evaluate HEAD to create evaluations before generating OKRs.',
        },
      );
    }

    // ========================================================================
    // STEP 4: Aggregate author stats
    // ========================================================================
    context.logger.info('Step 4: Aggregating author stats...');
    const sinceDate = since ? new Date(since) : undefined;

    const authorData = await AuthorStatsAggregatorService.aggregateAuthorStats(evalRoot, {
      targetAuthor: author,
      sinceDate,
    });

    if (authorData.size === 0) {
      return createErrorResponse(
        'Author not found',
        `No evaluations found for author '${author}'.`,
        {
          author,
          hint: 'Cannot generate OKRs without commit history. Check spelling or evaluate some commits first.',
        },
      );
    }

    const matchedAuthor = Array.from(authorData.keys())[0];
    const evaluations = authorData.get(matchedAuthor) || [];

    if (evaluations.length === 0) {
      return createErrorResponse(
        'No evaluations found',
        `Author '${matchedAuthor}' has no evaluations.`,
        { hint: 'Evaluate some commits first before generating OKRs.' },
      );
    }

    context.logger.info(`Found ${evaluations.length} evaluations for ${matchedAuthor}`);

    // ========================================================================
    // STEP 5: Analyze author
    // ========================================================================
    context.logger.info('Step 5: Analyzing author...');
    const analysis = AuthorStatsAggregatorService.analyzeAuthor(evaluations);

    // ========================================================================
    // STEP 6: Generate OKRs using OkrAgentService
    // ========================================================================
    context.logger.info('Step 6: Generating OKRs (this may take 10-30 seconds)...');
    const okrStartTime = Date.now();

    const agentService = new OkrAgentService(config);
    // Suppress console output during OKR generation to prevent emoji progress
    // messages from interfering with MCP stdio JSON-RPC protocol
    const okrData = await withSuppressedConsole(() =>
      agentService.generateOkrsForAuthor(
        matchedAuthor,
        analysis.stats,
        analysis.strengths,
        analysis.weaknesses,
        evaluations,
        evalRoot,
      )
    );

    const okrDurationMs = Date.now() - okrStartTime;
    context.logger.info(`OKR generation completed in ${okrDurationMs}ms`);

    // ========================================================================
    // STEP 7: Optionally save to disk
    // ========================================================================
    let savedTo: string | null = null;

    if (save) {
      context.logger.info('Step 7: Saving OKRs to disk...');
      try {
        const orchestrator = new OkrOrchestrator(config);
        const okrMap = new Map<string, unknown>();
        okrMap.set(matchedAuthor, okrData);
        await orchestrator.saveOkrs(evalRoot, okrMap);

        // Construct the save path
        const sanitizedAuthor = matchedAuthor.replace(/[^a-z0-9]/gi, '_').toLowerCase();
        const now = new Date();
        const date = now.toISOString().split('T')[0];
        const time = now.toTimeString().split(' ')[0].replace(/:/g, '-');
        savedTo = `.evaluated-commits/.okrs/${sanitizedAuthor}/okr_${date}_${time}.json`;

        context.logger.info(`OKRs saved to: ${savedTo}`);
      } catch (saveError) {
        context.logger.warn(`Failed to save OKRs: ${saveError}`);
        // Don't fail the request, just note it
        savedTo = null;
      }
    } else {
      context.logger.info('Step 7: Skipping save (save=false)');
    }

    // ========================================================================
    // STEP 8: Build response
    // ========================================================================
    const totalDurationMs = Date.now() - startTime;
    context.logger.info('Step 8: Building response...');
    context.logger.info(`generate_okr completed in ${totalDurationMs}ms`);
    context.logger.info('=== generate_okr COMPLETE ===');

    const response: Record<string, unknown> = {
      success: true,
      author: matchedAuthor,
      generatedAt: new Date().toISOString(),
      commitsAnalyzed: evaluations.length,
      strongPoints: okrData.strongPoints || [],
      weakPoints: okrData.weakPoints || [],
      knowledgeGaps: okrData.knowledgeGaps || [],
      okr3Month: okrData.okr3Month || null,
      okr6Month: okrData.okr6Month || null,
      okr12Month: okrData.okr12Month || null,
      actionPlan: okrData.actionPlan || [],
      progressReport: okrData.progressReport || null,
      timing: {
        totalDurationMs,
        okrGenerationMs: okrDurationMs,
      },
      provider: `${activeProvider} (${config.llm.model})`,
      configSource,
    };

    if (savedTo) {
      response.savedTo = savedTo;
    } else if (save) {
      response.saveWarning = 'OKRs generated but save to disk failed.';
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    const totalDuration = Date.now() - startTime;
    context.logger.error(`generate_okr failed after ${totalDuration}ms: ${error}`);

    // Use existing error classification
    const classified = classifyError(error);
    return createErrorResponse(classified.type, classified.message, {
      ...classified.details,
      author,
      durationMs: totalDuration,
      suggestion: classified.suggestion,
    });
  }
};

// ============================================================================
// EXPORTS
// ============================================================================

/**
 * Map tool names to their handlers
 */
export const TOOL_HANDLERS: Record<string, ContextualToolHandler> = {
  evaluate_commit: handleEvaluateCommit,
  check_config: handleCheckConfig,
  list_evaluations: handleListEvaluations,
  get_report: handleGetReport,
  get_author_stats: handleGetAuthorStats,
  generate_okr: handleGenerateOkr,
  batch_evaluate: handleBatchEvaluate,
  compare_commits: handleCompareCommits,
  get_team_stats: handleGetTeamStats,
  export_report: handleExportReport,
};

/**
 * Get handler for a tool by name
 */
export function getToolHandler(toolName: string): ContextualToolHandler | undefined {
  return TOOL_HANDLERS[toolName];
}
