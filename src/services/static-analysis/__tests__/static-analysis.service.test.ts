import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoggerService } from '../../../common/logger';
import { SilentTransport } from '../../../common/logger/transports/silent.transport';
import { StaticAnalysisConfig } from '../types';
import { spawnAsync } from '../spawn-helper';
import { ToolInstaller } from '../tool-installer';
import { StaticAnalysisService } from '../static-analysis.service';

vi.mock('../spawn-helper', () => ({
  spawnAsync: vi.fn(),
}));

const mockedSpawnAsync = vi.mocked(spawnAsync);

function createConfig(overrides: Partial<StaticAnalysisConfig> = {}): StaticAnalysisConfig {
  return {
    enabled: true,
    autoInstall: false,
    excludedPaths: [],
    semgrep: {
      enabled: true,
      rules: ['auto'],
      timeout: 30_000,
    },
    qlty: {
      enabled: false,
      timeout: 30_000,
    },
    maxFindings: 500,
    minSeverity: 'warning',
    ...overrides,
  };
}

describe('StaticAnalysisService', () => {
  let repoRoot: string;

  beforeEach(() => {
    mockedSpawnAsync.mockReset();
    ToolInstaller.resetForTests();
    LoggerService.setTransport(new SilentTransport());
    LoggerService.setLevel('debug');

    repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codewave-static-analysis-'));
    fs.mkdirSync(path.join(repoRoot, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, 'src', 'app.ts'), 'export const value = 1;\n');
    fs.writeFileSync(path.join(repoRoot, 'src', 'app.test.ts'), 'describe("x", () => {});\n');

    vi.spyOn(ToolInstaller, 'ensureAvailable').mockResolvedValue({
      semgrep: {
        available: true,
        executable: '/usr/bin/semgrep',
        installedNow: false,
      },
      qlty: {
        available: false,
        executable: null,
        installedNow: false,
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    ToolInstaller.resetForTests();
    LoggerService.resetForTests();
    if (fs.existsSync(repoRoot)) {
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it('runs semgrep on resolved commit files and returns findings/raw output', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        results: [
          {
            check_id: 'security.xss.rule',
            path: 'src/app.ts',
            start: { line: 2, col: 4 },
            extra: {
              message: 'Potential XSS',
              severity: 'ERROR',
              metadata: { category: 'security' },
            },
          },
        ],
      }),
      stderr: '',
      exitCode: 1,
      timedOut: false,
    });

    const result = await StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig()
    );

    expect(mockedSpawnAsync).toHaveBeenCalledWith(
      '/usr/bin/semgrep',
      ['scan', '--json', '--quiet', '--oss-only', '--config', 'auto', 'src/app.ts'],
      { cwd: repoRoot, timeout: 30_000 }
    );
    expect(result.summary.counts.total).toBe(1);
    expect(result.summary.findings[0]).toMatchObject({
      source: 'semgrep',
      file: 'src/app.ts',
      severity: 'error',
      ruleId: 'security.xss.rule',
    });
    expect(result.rawOutputs.semgrep?.exitCode).toBe(1);
    expect(result.summary.available.semgrep).toBe(true);
    expect(result.summary.available.qlty).toBe(false);
    expect(result.summary.timing.toolAvailabilityMs).toBeTypeOf('number');
    expect(result.summary.timing.scopeResolutionMs).toBeTypeOf('number');
    expect(result.summary.timing.postProcessMs).toBeTypeOf('number');
    expect(result.summary.timing.overheadMs).toBeTypeOf('number');
  });

  it('surfaces Semgrep engine warnings from top-level errors', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        results: [],
        errors: [
          {
            rule_id: 'javascript.some.rule',
            path: 'src/app.ts',
            message: 'Internal matching error: engine limitation',
          },
        ],
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const result = await StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig()
    );

    expect(result.summary.warnings.some((warning) => warning.includes('Semgrep engine warning'))).toBe(
      true
    );
    expect(
      result.summary.warnings.some((warning) => warning.includes('javascript.some.rule'))
    ).toBe(true);
  });

  it('suppresses Pro-engine-only Semgrep warnings while keeping actionable warnings', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        results: [],
        errors: [
          {
            rule_id: 'javascript.pro.only',
            path: 'src/app.ts',
            message: 'metavariable-name:module(s) operator is only supported in the Pro engine',
          },
          {
            rule_id: 'javascript.actionable',
            path: 'src/app.ts',
            message: 'Internal matching error: parser timeout',
          },
        ],
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const result = await StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig()
    );

    expect(
      result.summary.warnings.some((warning) => warning.includes('javascript.pro.only'))
    ).toBe(false);
    expect(
      result.summary.warnings.some((warning) => warning.includes('javascript.actionable'))
    ).toBe(true);
  });

  it('always excludes test files regardless of configured excludedPaths', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({ results: [] }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const result = await StaticAnalysisService.analyze(
      ['src/app.ts', 'src/app.test.ts'],
      repoRoot,
      createConfig({ excludedPaths: [] })
    );

    expect(mockedSpawnAsync).toHaveBeenCalledWith(
      '/usr/bin/semgrep',
      ['scan', '--json', '--quiet', '--oss-only', '--config', 'auto', 'src/app.ts'],
      { cwd: repoRoot, timeout: 30_000 }
    );
    expect(result.summary.skippedFiles.excluded).toContain('src/app.test.ts');
  });

  it('returns empty findings when scope resolution yields no scan files', async () => {
    const result = await StaticAnalysisService.analyze(
      ['src/missing.ts'],
      repoRoot,
      createConfig()
    );

    expect(mockedSpawnAsync).not.toHaveBeenCalled();
    expect(result.summary.counts.total).toBe(0);
    expect(result.summary.warnings).toContain(
      'No eligible commit files for static analysis after scope resolution.'
    );
    expect(result.summary.skippedFiles.missing).toContain('src/missing.ts');
  });

  it('applies min severity filter and max findings cap', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        results: [
          {
            check_id: 'rule.info',
            path: 'src/app.ts',
            start: { line: 1, col: 1 },
            extra: { message: 'info', severity: 'INFO', metadata: {} },
          },
          {
            check_id: 'rule.error.one',
            path: 'src/app.ts',
            start: { line: 2, col: 1 },
            extra: { message: 'err1', severity: 'ERROR', metadata: {} },
          },
          {
            check_id: 'rule.error.two',
            path: 'src/app.ts',
            start: { line: 3, col: 1 },
            extra: { message: 'err2', severity: 'ERROR', metadata: {} },
          },
        ],
      }),
      stderr: '',
      exitCode: 1,
      timedOut: false,
    });

    const result = await StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig({
        minSeverity: 'warning',
        maxFindings: 1,
      })
    );

    expect(result.summary.totalBeforeCap).toBe(2);
    expect(result.summary.findings).toHaveLength(1);
    expect(result.summary.findings[0].severity).toBe('error');
    expect(result.summary.truncated).toBe(true);
  });

  it('runs qlty when enabled and available (with semgrep disabled in this test)', async () => {
    vi.mocked(ToolInstaller.ensureAvailable).mockResolvedValue({
      semgrep: {
        available: true,
        executable: '/usr/bin/semgrep',
        installedNow: false,
      },
      qlty: {
        available: true,
        executable: '/usr/bin/qlty',
        installedNow: false,
      },
    });
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        runs: [
          {
            results: [
              {
                ruleId: 'qlty/complexity/high',
                level: 'warning',
                message: { text: 'Cyclomatic complexity too high' },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: 'src/app.ts' },
                      region: { startLine: 10, startColumn: 2 },
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const result = await StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig({
        semgrep: {
          enabled: false,
          rules: ['auto'],
          timeout: 30_000,
        },
        qlty: {
          enabled: true,
          timeout: 30_000,
        },
      })
    );

    expect(mockedSpawnAsync).toHaveBeenCalledWith(
      '/usr/bin/qlty',
      ['check', '--sarif', '--no-progress', 'src/app.ts'],
      { cwd: repoRoot, timeout: 30_000 }
    );
    expect(result.summary.available.semgrep).toBe(false);
    expect(result.summary.available.qlty).toBe(true);
    expect(result.summary.timing.qltyMs).toBeTypeOf('number');
    expect(result.summary.findings[0]).toMatchObject({
      source: 'qlty',
      category: 'complexity',
      severity: 'warning',
    });
    expect(result.rawOutputs.qlty?.exitCode).toBe(0);
  });

  it('does not run qlty when qlty is enabled but unavailable', async () => {
    vi.mocked(ToolInstaller.ensureAvailable).mockResolvedValue({
      semgrep: {
        available: true,
        executable: '/usr/bin/semgrep',
        installedNow: false,
      },
      qlty: {
        available: false,
        executable: null,
        installedNow: false,
      },
    });
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({ results: [] }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const result = await StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig({
        semgrep: {
          enabled: false,
          rules: ['auto'],
          timeout: 30_000,
        },
        qlty: {
          enabled: true,
          timeout: 30_000,
        },
      })
    );

    expect(mockedSpawnAsync).not.toHaveBeenCalled();
    expect(result.summary.available.qlty).toBe(false);
    expect(result.summary.warnings).not.toContain('Qlty runner is not implemented yet; qlty scan skipped.');
  });

  it('keeps semgrep unavailable warning text unchanged', async () => {
    vi.mocked(ToolInstaller.ensureAvailable).mockResolvedValue({
      semgrep: {
        available: false,
        executable: null,
        installedNow: false,
      },
      qlty: {
        available: false,
        executable: null,
        installedNow: false,
      },
    });

    const result = await StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig()
    );

    expect(mockedSpawnAsync).not.toHaveBeenCalled();
    expect(result.summary.available.semgrep).toBe(false);
    expect(result.summary.warnings).toContain('Semgrep is not available; semgrep scan skipped.');
  });

  it('returns immediately when static analysis is disabled', async () => {
    const availabilitySpy = vi.spyOn(ToolInstaller, 'ensureAvailable');
    const result = await StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig({ enabled: false })
    );

    expect(availabilitySpy).not.toHaveBeenCalled();
    expect(mockedSpawnAsync).not.toHaveBeenCalled();
    expect(result.summary.counts.total).toBe(0);
    expect(result.summary.warnings).toContain('Static analysis disabled by configuration.');
  });
});
