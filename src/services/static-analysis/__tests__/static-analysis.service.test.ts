import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoggerService } from '../../../common/logger';
import { SilentTransport } from '../../../common/logger/transports/silent.transport';
import { IToolRunner, StaticAnalysisConfig } from '../types';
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

function createChangedLineDiff(): string {
  return `diff --git a/src/app.ts b/src/app.ts
index 1234567..89abcde 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -10,2 +10,3 @@
 const old = 1;
-const value = old;
+const value = old + 1;
+const added = true;
 return value;
`;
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

  it('runs semgrep during evaluation when semgrep is enabled and qlty is disabled', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        results: [
          {
            check_id: 'semgrep/rule',
            path: 'src/app.ts',
            start: { line: 1, col: 1 },
            extra: {
              message: 'semgrep finding',
              severity: 'WARNING',
              metadata: { category: 'security' },
            },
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

    expect(mockedSpawnAsync).toHaveBeenCalledTimes(1);
    expect(mockedSpawnAsync).toHaveBeenCalledWith(
      '/usr/bin/semgrep',
      ['scan', '--json', '--quiet', '--oss-only', '--config', 'auto', 'src/app.ts'],
      { cwd: repoRoot, timeout: 30_000 }
    );
    expect(result.summary.counts.total).toBe(1);
    expect(result.summary.available.semgrep).toBe(true);
    expect(result.summary.available.qlty).toBe(false);
    expect(result.summary.timing.toolAvailabilityMs).toBeTypeOf('number');
    expect(result.summary.timing.scopeResolutionMs).toBeTypeOf('number');
    expect(result.summary.timing.postProcessMs).toBeTypeOf('number');
    expect(result.summary.timing.overheadMs).toBeTypeOf('number');
  });

  it('always excludes test files regardless of configured excludedPaths', async () => {
    const result = await StaticAnalysisService.analyze(
      ['src/app.ts', 'src/app.test.ts'],
      repoRoot,
      createConfig({
        excludedPaths: [],
        semgrep: {
          enabled: false,
          rules: ['auto'],
          timeout: 30_000,
        },
      })
    );

    expect(mockedSpawnAsync).not.toHaveBeenCalled();
    expect(result.summary.skippedFiles.excluded).toContain('src/app.test.ts');
  });

  it('ignores config.autoInstall at runtime and emits a deprecation warning', async () => {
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
        autoInstall: true,
        semgrep: {
          enabled: false,
          rules: ['auto'],
          timeout: 30_000,
        },
        qlty: {
          enabled: false,
          timeout: 30_000,
          smells: {
            enabled: false,
            timeout: 30_000,
            includeDuplication: true,
          },
        },
      })
    );

    expect(ToolInstaller.ensureAvailable).toHaveBeenCalledWith(false, false);
    expect(result.summary.warnings).toContainEqual(
      expect.stringContaining(
        'staticAnalysis.autoInstall=true is deprecated and ignored during evaluation.'
      )
    );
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

  it('emits missing tool warning and setup hint when static analysis is enabled but tools are unavailable', async () => {
    vi.mocked(ToolInstaller.ensureAvailable).mockResolvedValue({
      semgrep: {
        available: false,
        executable: null,
        installedNow: false,
        error: 'semgrep not available',
      },
      qlty: {
        available: false,
        executable: null,
        installedNow: false,
        error: 'qlty not available',
      },
    });

    const result = await StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig({
        semgrep: {
          enabled: true,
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

    expect(mockedSpawnAsync).not.toHaveBeenCalled();
    expect(result.summary.warnings).toContain(
      'Static analysis requested, but tools are not installed. Continuing without unavailable analyzers.'
    );
    expect(result.summary.warnings).toContain(
      "Run 'codewave config --init' and choose 'Yes' for static analyzer installation to enable Semgrep/Qlty."
    );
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

  it('runs semgrep in parallel with a serialized qlty pipeline', async () => {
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

    let resolveSemgrep:
      | ((value: { stdout: string; stderr: string; exitCode: number | null; timedOut: boolean }) => void)
      | null = null;

    mockedSpawnAsync.mockImplementation((command, args) => {
      if (command === '/usr/bin/semgrep') {
        return new Promise((resolve) => {
          resolveSemgrep = resolve;
        });
      }

      if (command === '/usr/bin/qlty' && args[0] === 'check') {
        return Promise.resolve({
          stdout: JSON.stringify({
            runs: [
              {
                results: [
                  {
                    ruleId: 'qlty/check/parallel',
                    level: 'warning',
                    message: { text: 'qlty check finding' },
                    locations: [
                      {
                        physicalLocation: {
                          artifactLocation: { uri: 'src/app.ts' },
                          region: { startLine: 11, startColumn: 1 },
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
      }

      if (command === '/usr/bin/qlty' && args[0] === 'smells') {
        return Promise.resolve({
          stdout: JSON.stringify({
            runs: [
              {
                results: [
                  {
                    ruleId: 'qlty/smells/parallel',
                    level: 'warning',
                    message: { text: 'qlty smells finding' },
                    locations: [
                      {
                        physicalLocation: {
                          artifactLocation: { uri: 'src/app.ts' },
                          region: { startLine: 12, startColumn: 1 },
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
      }

      return Promise.resolve({
        stdout: '',
        stderr: '',
        exitCode: 0,
        timedOut: false,
      });
    });

    const analyzePromise = StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig({
        semgrep: {
          enabled: true,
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
        minSeverity: 'info',
      })
    );

    for (let i = 0; i < 20; i += 1) {
      const qltyCallCount = mockedSpawnAsync.mock.calls.filter((call) => call[0] === '/usr/bin/qlty')
        .length;
      if (qltyCallCount >= 2) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    const semgrepCalls = mockedSpawnAsync.mock.calls.filter((call) => call[0] === '/usr/bin/semgrep');
    const qltyCalls = mockedSpawnAsync.mock.calls.filter((call) => call[0] === '/usr/bin/qlty');

    expect(semgrepCalls).toHaveLength(1);
    expect(qltyCalls).toHaveLength(2);
    expect(qltyCalls[0]?.[1]).toEqual(['check', '--sarif', '--no-progress', 'src/app.ts']);
    expect(qltyCalls[1]?.[1]).toEqual([
      'smells',
      '--sarif',
      '--quiet',
      '--no-snippets',
      'src/app.ts',
    ]);
    expect(resolveSemgrep).not.toBeNull();

    resolveSemgrep!({
      stdout: JSON.stringify({
        results: [
          {
            check_id: 'semgrep/parallel',
            path: 'src/app.ts',
            start: { line: 13, col: 1 },
            extra: {
              message: 'semgrep finding',
              severity: 'WARNING',
              metadata: { category: 'security' },
            },
          },
        ],
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const result = await analyzePromise;

    expect(result.summary.findings.some((finding) => finding.runnerId === 'semgrep')).toBe(true);
    expect(result.summary.findings.some((finding) => finding.runnerId === 'qlty-check')).toBe(true);
    expect(result.summary.findings.some((finding) => finding.runnerId === 'qlty-smells')).toBe(true);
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

  it('surfaces semgrep availability error when semgrep is enabled but unavailable', async () => {
    vi.mocked(ToolInstaller.ensureAvailable).mockResolvedValue({
      semgrep: {
        available: false,
        executable: null,
        installedNow: false,
        error: 'semgrep failed to install',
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
    expect(result.summary.warnings).toContain('semgrep failed to install');
  });

  it('keeps only changed-line findings for qlty check and qlty smells', async () => {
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
                  ruleId: 'qlty/check/changed-line',
                  level: 'warning',
                  message: { text: 'changed line finding' },
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: 'src/app.ts' },
                        region: { startLine: 11, startColumn: 1 },
                      },
                    },
                  ],
                },
                {
                  ruleId: 'qlty/check/unchanged-line',
                  level: 'warning',
                  message: { text: 'unchanged line finding' },
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: 'src/app.ts' },
                        region: { startLine: 14, startColumn: 1 },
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
                  ruleId: 'qlty/smells/changed-line',
                  level: 'warning',
                  message: { text: 'changed smell' },
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: 'src/app.ts' },
                        region: { startLine: 12, startColumn: 1 },
                      },
                    },
                  ],
                },
                {
                  ruleId: 'qlty/smells/file-level',
                  level: 'warning',
                  message: { text: 'file level smell' },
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
      }),
      {
        commitDiff: createChangedLineDiff(),
      }
    );

    expect(result.summary.findings).toHaveLength(2);
    expect(result.summary.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ runnerId: 'qlty-check', ruleId: 'qlty/check/changed-line' }),
        expect.objectContaining({ runnerId: 'qlty-smells', ruleId: 'qlty/smells/changed-line' }),
      ])
    );
    expect(result.summary.findings.some((finding) => finding.ruleId === 'qlty/check/unchanged-line')).toBe(
      false
    );
    expect(result.summary.findings.some((finding) => finding.ruleId === 'qlty/smells/file-level')).toBe(
      false
    );
  });

  it('applies changed-line filtering to semgrep findings when semgrep findings are provided', async () => {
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

    const semgrepRunner: IToolRunner = {
      name: 'semgrep',
      scan: vi.fn().mockResolvedValue({
        findings: [
          {
            source: 'semgrep',
            runnerId: 'semgrep',
            file: 'src/app.ts',
            line: 11,
            column: 1,
            message: 'changed semgrep finding',
            severity: 'warning',
            category: 'security',
            ruleId: 'semgrep.changed',
          },
          {
            source: 'semgrep',
            runnerId: 'semgrep',
            file: 'src/app.ts',
            line: 14,
            column: 1,
            message: 'unchanged semgrep finding',
            severity: 'warning',
            category: 'security',
            ruleId: 'semgrep.unchanged',
          },
        ],
        rawOutput: {
          stdout: JSON.stringify({ results: [] }),
          stderr: '',
          exitCode: 0,
          timedOut: false,
        },
      }),
    };

    vi.spyOn(StaticAnalysisService as any, 'getToolRunnerPlans').mockReturnValue([
      {
        id: 'semgrep',
        source: 'semgrep',
        runnable: true,
        timeoutMs: 30_000,
        warnings: [],
        createRunner: () => semgrepRunner,
      },
    ]);

    const result = await StaticAnalysisService.analyze(
      ['src/app.ts'],
      repoRoot,
      createConfig({
        semgrep: {
          enabled: true,
          rules: ['auto'],
          timeout: 30_000,
        },
        qlty: {
          enabled: false,
          timeout: 30_000,
          smells: {
            enabled: false,
            timeout: 30_000,
            includeDuplication: true,
          },
        },
      }),
      {
        commitDiff: createChangedLineDiff(),
      }
    );

    expect(mockedSpawnAsync).not.toHaveBeenCalled();
    expect(result.summary.findings).toHaveLength(1);
    expect(result.summary.findings[0]).toMatchObject({
      runnerId: 'semgrep',
      ruleId: 'semgrep.changed',
      line: 11,
    });
    expect(result.summary.findings.some((finding) => finding.ruleId === 'semgrep.unchanged')).toBe(
      false
    );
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
