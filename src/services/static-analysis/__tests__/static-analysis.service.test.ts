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
    autoInstallSystemDeps: false,
    excludedPaths: [],
    semgrep: {
      enabled: true,
      rules: ['auto'],
      timeout: 30_000,
    },
    qlty: {
      enabled: false,
      timeout: 30_000,
      smells: {
        enabled: true,
        timeout: 30_000,
        includeDuplication: true,
      },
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

  it('does not run semgrep during evaluation when qlty is disabled', async () => {
    const result = await StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig()
    );

    expect(mockedSpawnAsync).not.toHaveBeenCalled();
    expect(result.summary.counts.total).toBe(0);
    expect(result.summary.available.semgrep).toBe(false);
    expect(result.summary.available.qlty).toBe(false);
    expect(result.summary.warnings).toContain('No static analysis runners available to execute.');
    expect(result.summary.timing.toolAvailabilityMs).toBeTypeOf('number');
    expect(result.summary.timing.scopeResolutionMs).toBeTypeOf('number');
    expect(result.summary.timing.postProcessMs).toBeTypeOf('number');
    expect(result.summary.timing.overheadMs).toBeTypeOf('number');
  });

  it('always excludes test files regardless of configured excludedPaths', async () => {
    const result = await StaticAnalysisService.analyze(
      ['src/app.ts', 'src/app.test.ts'],
      repoRoot,
      createConfig({ excludedPaths: [] })
    );

    expect(mockedSpawnAsync).not.toHaveBeenCalled();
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
                ruleId: 'qlty/info',
                level: 'note',
                message: { text: 'info' },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: 'src/app.ts' },
                      region: { startLine: 1, startColumn: 1 },
                    },
                  },
                ],
              },
              {
                ruleId: 'qlty/error/one',
                level: 'error',
                message: { text: 'err1' },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: 'src/app.ts' },
                      region: { startLine: 2, startColumn: 1 },
                    },
                  },
                ],
              },
              {
                ruleId: 'qlty/error/two',
                level: 'error',
                message: { text: 'err2' },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: 'src/app.ts' },
                      region: { startLine: 3, startColumn: 1 },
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
          smells: {
            enabled: false,
            timeout: 30_000,
            includeDuplication: true,
          },
        },
        minSeverity: 'warning',
        maxFindings: 1,
      })
    );

    expect(result.summary.totalBeforeCap).toBe(2);
    expect(result.summary.findings).toHaveLength(1);
    expect(result.summary.findings[0].severity).toBe('error');
    expect(result.summary.truncated).toBe(true);
  });

  it('runs qlty check when enabled and available with smells disabled', async () => {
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
          smells: {
            enabled: false,
            timeout: 30_000,
            includeDuplication: true,
          },
        },
      })
    );

    expect(mockedSpawnAsync).toHaveBeenCalledTimes(1);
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
      runnerId: 'qlty-check',
      category: 'complexity',
      severity: 'warning',
    });
    expect(result.rawOutputs.qlty?.exitCode).toBe(0);
    expect(result.rawOutputs.qltySmells).toBeUndefined();
    expect(result.summary.counts.byRunner['qlty-check']).toBe(1);
    expect(result.summary.counts.byRunner['qlty-smells']).toBe(0);
  });

  it('runs qlty check and qlty smells when both are enabled and available', async () => {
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

    mockedSpawnAsync
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          runs: [
            {
              results: [
                {
                  ruleId: 'prettier:fmt',
                  level: 'note',
                  message: { text: 'Incorrect formatting' },
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: 'src/app.ts' },
                        region: { startLine: 1, startColumn: 1 },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        }),
        stderr: '',
        exitCode: 1,
        timedOut: false,
      })
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          runs: [
            {
              results: [
                {
                  ruleId: 'qlty:function-complexity',
                  level: 'warning',
                  message: { text: 'Function with high complexity (count = 24): analyze' },
                  taxa: [{ id: 'structure', name: 'structure' }],
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: 'src/app.ts' },
                        region: { startLine: 20, startColumn: 1 },
                      },
                    },
                  ],
                },
              ],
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
        semgrep: {
          enabled: false,
          rules: ['auto'],
          timeout: 30_000,
        },
        qlty: {
          enabled: true,
          timeout: 30_000,
          smells: {
            enabled: true,
            timeout: 12_000,
            includeDuplication: false,
          },
        },
        minSeverity: 'info',
      })
    );

    expect(mockedSpawnAsync).toHaveBeenCalledTimes(2);
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      1,
      '/usr/bin/qlty',
      ['check', '--sarif', '--no-progress', 'src/app.ts'],
      { cwd: repoRoot, timeout: 30_000 }
    );
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      2,
      '/usr/bin/qlty',
      ['smells', '--sarif', '--quiet', '--no-snippets', '--no-duplication', 'src/app.ts'],
      { cwd: repoRoot, timeout: 12_000 }
    );

    expect(result.summary.available.semgrep).toBe(false);
    expect(result.summary.available.qlty).toBe(true);
    expect(result.summary.timing.qltyMs).toBeTypeOf('number');
    expect(result.summary.findings.some((finding) => finding.category === 'complexity')).toBe(true);
    expect(result.summary.findings.some((finding) => finding.runnerId === 'qlty-check')).toBe(true);
    expect(result.summary.findings.some((finding) => finding.runnerId === 'qlty-smells')).toBe(true);
    expect(result.summary.counts.byRunner['qlty-check']).toBeGreaterThan(0);
    expect(result.summary.counts.byRunner['qlty-smells']).toBeGreaterThan(0);
    expect(result.rawOutputs.qlty?.exitCode).toBe(1);
    expect(result.rawOutputs.qltySmells?.exitCode).toBe(1);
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
          smells: {
            enabled: true,
            timeout: 30_000,
            includeDuplication: true,
          },
        },
      })
    );

    expect(mockedSpawnAsync).not.toHaveBeenCalled();
    expect(result.summary.available.qlty).toBe(false);
    expect(result.summary.warnings).not.toContain('Qlty runner is not implemented yet; qlty scan skipped.');
  });

  it('does not add semgrep unavailable warnings while semgrep execution is disabled', async () => {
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
    expect(result.summary.warnings).not.toContain('Semgrep is not available; semgrep scan skipped.');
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
