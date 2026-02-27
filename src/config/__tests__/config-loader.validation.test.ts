import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config-loader';
import { STATIC_ANALYSIS_DEFAULT_EXCLUDED_PATHS } from '../default-config';
import { ConfigValidationError } from '../config-validator';

describe('loadConfig validation behavior', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codewave-config-loader-'));
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('loads valid config file successfully', () => {
    const configPath = path.join(tempRoot, '.codewave.config.json');
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        llm: {
          provider: 'openai',
        },
        staticAnalysis: {
          semgrep: {
            timeout: 30000,
          },
          qlty: {
            smells: {
              includeDuplication: false,
            },
          },
        },
      })
    );

    const loaded = loadConfig(configPath);
    expect(loaded).not.toBeNull();
    expect(loaded?.staticAnalysis?.semgrep.timeout).toBe(30000);
    expect(loaded?.staticAnalysis?.autoInstall).toBe(false);
    expect(loaded?.staticAnalysis?.autoInstallSystemDeps).toBe(false);
    expect(loaded?.staticAnalysis?.qlty.smells.enabled).toBe(true);
    expect(loaded?.staticAnalysis?.qlty.smells.timeout).toBe(60000);
    expect(loaded?.staticAnalysis?.qlty.smells.includeDuplication).toBe(false);
    expect(loaded?.staticAnalysis?.excludedPaths).toContain('docs/**');
    expect(loaded?.staticAnalysis?.excludedPaths).toContain('**/package-lock.json');
    expect(loaded?.staticAnalysis?.excludedPaths).toContain('**/Cargo.lock');
    expect(loaded?.staticAnalysis?.excludedPaths).toContain('**/Pipfile.lock');
    expect(loaded?.staticAnalysis?.excludedPaths).toContain('**/.terraform.lock.hcl');
  });

  it('supports overriding autoInstallSystemDeps', () => {
    const configPath = path.join(tempRoot, '.codewave.config.json');
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        staticAnalysis: {
          autoInstallSystemDeps: true,
        },
      })
    );

    const loaded = loadConfig(configPath);
    expect(loaded?.staticAnalysis?.autoInstallSystemDeps).toBe(true);
  });

  it('throws ConfigValidationError for semantic invalid staticAnalysis config', () => {
    const configPath = path.join(tempRoot, '.codewave.config.json');
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        staticAnalysis: {
          minSeverity: 'critical',
          semgrep: {
            timeout: 0,
          },
        },
      })
    );

    expect(() => loadConfig(configPath)).toThrow(ConfigValidationError);
  });

  it('returns null when config file is missing', () => {
    const configPath = path.join(tempRoot, '.codewave.config.json');
    const loaded = loadConfig(configPath);
    expect(loaded).toBeNull();
  });

  it('throws parse error for malformed json', () => {
    const configPath = path.join(tempRoot, '.codewave.config.json');
    fs.writeFileSync(configPath, '{"staticAnalysis": {');

    expect(() => loadConfig(configPath)).toThrow(
      /Failed to parse config file at .*\.codewave\.config\.json/
    );
  });

  describe('staticAnalysis.excludedPaths merge behavior', () => {
    it('merges user excludedPaths on top of defaults instead of replacing them', () => {
      const configPath = path.join(tempRoot, '.codewave.config.json');
      fs.writeFileSync(
        configPath,
        JSON.stringify({
          staticAnalysis: {
            excludedPaths: ['my-custom-dir/**', 'legacy/**'],
          },
        })
      );

      const loaded = loadConfig(configPath);
      const paths = loaded?.staticAnalysis?.excludedPaths ?? [];

      // User patterns are present
      expect(paths).toContain('my-custom-dir/**');
      expect(paths).toContain('legacy/**');

      // Defaults are still present
      expect(paths).toContain('node_modules/**');
      expect(paths).toContain('dist/**');
      expect(paths).toContain('docs/**');
      expect(paths).toContain('**/package-lock.json');
      expect(paths).toContain('**/Cargo.lock');
    });

    it('preserves all defaults when user provides no excludedPaths', () => {
      const configPath = path.join(tempRoot, '.codewave.config.json');
      fs.writeFileSync(
        configPath,
        JSON.stringify({
          staticAnalysis: {
            semgrep: { timeout: 30000 },
          },
        })
      );

      const loaded = loadConfig(configPath);
      const paths = loaded?.staticAnalysis?.excludedPaths ?? [];

      for (const defaultPattern of STATIC_ANALYSIS_DEFAULT_EXCLUDED_PATHS) {
        expect(paths).toContain(defaultPattern);
      }
    });

    it('deduplicates when user provides a pattern that already exists in defaults', () => {
      const configPath = path.join(tempRoot, '.codewave.config.json');
      fs.writeFileSync(
        configPath,
        JSON.stringify({
          staticAnalysis: {
            excludedPaths: ['node_modules/**', 'dist/**', 'my-extra/**'],
          },
        })
      );

      const loaded = loadConfig(configPath);
      const paths = loaded?.staticAnalysis?.excludedPaths ?? [];

      const nodeModulesCount = paths.filter((p: string) => p === 'node_modules/**').length;
      expect(nodeModulesCount).toBe(1);

      const distCount = paths.filter((p: string) => p === 'dist/**').length;
      expect(distCount).toBe(1);

      expect(paths).toContain('my-extra/**');
    });

    it('keeps all defaults when user sets excludedPaths to an empty array', () => {
      const configPath = path.join(tempRoot, '.codewave.config.json');
      fs.writeFileSync(
        configPath,
        JSON.stringify({
          staticAnalysis: {
            excludedPaths: [],
          },
        })
      );

      const loaded = loadConfig(configPath);
      const paths = loaded?.staticAnalysis?.excludedPaths ?? [];

      expect(paths.length).toBe(STATIC_ANALYSIS_DEFAULT_EXCLUDED_PATHS.length);
    });
  });
});
