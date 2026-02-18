// src/config/config-loader.ts
// Loads config from .codewave.config.json - never prompts, requires config file

import fs from 'fs';
import path from 'path';
import { DEFAULT_CONFIG } from './default-config';
import { AppConfig } from './config.interface';
import { ConfigValidationError, validateConfig } from './config-validator';

/**
 * Load configuration from file
 * @param configPath Optional path to config file (defaults to .codewave.config.json in cwd)
 * @returns Merged configuration (file + defaults)
 */
export function loadConfig(configPath?: string): AppConfig | null {
  const resolvedPath = configPath || path.resolve(process.cwd(), '.codewave.config.json');

  // Check if config file exists
  if (!fs.existsSync(resolvedPath)) {
    return null; // Config not found - caller should handle
  }

  try {
    const fileContent = fs.readFileSync(resolvedPath, 'utf-8');
    const userConfig: Partial<AppConfig> = JSON.parse(fileContent);
    const documentationDefaults: NonNullable<AppConfig['documentation']> =
      DEFAULT_CONFIG.documentation ?? { enabled: true, patterns: [] };
    const staticAnalysisDefaults: NonNullable<AppConfig['staticAnalysis']> = DEFAULT_CONFIG.staticAnalysis ?? {
      enabled: true,
      autoInstall: true,
      autoInstallSystemDeps: false,
      excludedPaths: [
        '.git/**',
        'node_modules/**',
        '.venv/**',
        'venv/**',
        'env/**',
        'dist/**',
        'build/**',
        'out/**',
        'coverage/**',
        '.next/**',
        '.nuxt/**',
        '.cache/**',
        '.turbo/**',
        '**/__tests__/**',
        '**/test/**',
        '**/tests/**',
        '**/*.test.*',
        '**/*.spec.*',
        '**/*_test.*',
        '**/*_spec.*',
      ],
      semgrep: {
        enabled: true,
        rules: ['auto'],
        timeout: 60000,
      },
      qlty: {
        enabled: true,
        timeout: 60000,
        smells: {
          enabled: true,
          timeout: 60000,
          includeDuplication: true,
        },
      },
      maxFindings: 500,
      minSeverity: 'warning',
    };

    // Deep merge with defaults (section-level spread, nested for sub-objects)
    const merged: AppConfig = {
      apiKeys: { ...DEFAULT_CONFIG.apiKeys, ...(userConfig.apiKeys || {}) },
      llm: { ...DEFAULT_CONFIG.llm, ...(userConfig.llm || {}) },
      agents: { ...DEFAULT_CONFIG.agents, ...(userConfig.agents || {}) },
      output: { ...DEFAULT_CONFIG.output, ...(userConfig.output || {}) },
      tracing: { ...DEFAULT_CONFIG.tracing, ...(userConfig.tracing || {}) },
      documentation: userConfig.documentation
        ? { ...documentationDefaults, ...userConfig.documentation }
        : documentationDefaults,
      staticAnalysis: userConfig.staticAnalysis
        ? {
            ...staticAnalysisDefaults,
            ...userConfig.staticAnalysis,
            semgrep: {
              ...staticAnalysisDefaults.semgrep,
              ...(userConfig.staticAnalysis.semgrep || {}),
            },
            qlty: {
              ...staticAnalysisDefaults.qlty,
              ...(userConfig.staticAnalysis.qlty || {}),
              smells: {
                ...staticAnalysisDefaults.qlty.smells,
                ...(userConfig.staticAnalysis.qlty?.smells || {}),
              },
            },
          }
        : staticAnalysisDefaults,
    };

    validateConfig(merged);

    return merged;
  } catch (err) {
    if (err instanceof ConfigValidationError) {
      throw err;
    }

    throw new Error(
      `Failed to parse config file at ${resolvedPath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

/**
 * Check if config file exists
 */
export function configExists(configPath?: string): boolean {
  const resolvedPath = configPath || path.resolve(process.cwd(), '.codewave.config.json');
  return fs.existsSync(resolvedPath);
}
