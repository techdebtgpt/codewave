import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config-loader';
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
});
