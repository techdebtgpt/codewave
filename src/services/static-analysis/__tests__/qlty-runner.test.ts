import fs, { PathLike } from 'fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoggerService } from '../../../common/logger';
import { SilentTransport } from '../../../common/logger/transports/silent.transport';
import { QltyRunner } from '../qlty-runner';
import { spawnAsync } from '../spawn-helper';

vi.mock('../spawn-helper', () => ({
  spawnAsync: vi.fn(),
}));

const mockedSpawnAsync = vi.mocked(spawnAsync);
let existsSyncSpy: ReturnType<typeof vi.spyOn>;

describe('QltyRunner', () => {
  beforeEach(() => {
    mockedSpawnAsync.mockReset();
    existsSyncSpy = vi.spyOn(fs, 'existsSync').mockReturnValue(false);
    LoggerService.setTransport(new SilentTransport());
    LoggerService.setLevel('debug');
  });

  afterEach(() => {
    existsSyncSpy.mockRestore();
    LoggerService.resetForTests();
  });

  it('parses valid SARIF output into unified findings', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        runs: [
          {
            tool: {
              driver: {
                rules: [
                  {
                    id: 'qlty/security/sql-injection',
                    properties: { tags: ['security'] },
                  },
                ],
              },
            },
            results: [
              {
                ruleId: 'qlty/security/sql-injection',
                level: 'warning',
                message: { text: 'Possible SQL injection' },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: 'src/db.ts' },
                      region: { startLine: 12, startColumn: 7 },
                    },
                  },
                ],
                fixes: [{}],
              },
            ],
          },
        ],
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const runner = new QltyRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/db.ts'], '/repo', 30_000);

    expect(mockedSpawnAsync).toHaveBeenCalledWith(
      '/usr/bin/qlty',
      ['check', '--sarif', '--no-progress', 'src/db.ts'],
      { cwd: '/repo', timeout: 30_000 }
    );
    expect(result.findings).toEqual([
      {
        source: 'qlty',
        runnerId: 'qlty-check',
        file: 'src/db.ts',
        line: 12,
        column: 7,
        message: 'Possible SQL injection',
        severity: 'warning',
        category: 'security',
        ruleId: 'qlty/security/sql-injection',
        fixable: true,
      },
    ]);
  });

  it('parses findings even when qlty exits non-zero', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        runs: [
          {
            results: [
              {
                ruleId: 'qlty/bug/null-check',
                level: 'error',
                message: { text: 'Potential null dereference' },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: 'src/service.ts' },
                      region: { startLine: 4, startColumn: 2 },
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
      stderr: '',
      exitCode: 2,
      timedOut: false,
    });

    const runner = new QltyRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/service.ts'], '/repo', 15_000);

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      severity: 'error',
      category: 'bug',
      ruleId: 'qlty/bug/null-check',
    });
    expect(result.rawOutput.exitCode).toBe(2);
  });

  it('returns empty findings when qlty scan times out', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: '',
      stderr: 'timed out',
      exitCode: null,
      timedOut: true,
    });

    const runner = new QltyRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/a.ts'], '/repo', 1_000);

    expect(result.findings).toEqual([]);
    expect(result.rawOutput.timedOut).toBe(true);
  });

  it('falls back to text parsing when SARIF is malformed', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: 'src/metrics.ts:22:5 warning [complexity] Cyclomatic complexity exceeds threshold',
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const runner = new QltyRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/metrics.ts'], '/repo', 5_000);

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      file: 'src/metrics.ts',
      line: 22,
      column: 5,
      severity: 'warning',
      category: 'complexity',
      message: 'Cyclomatic complexity exceeds threshold',
      ruleId: 'qlty.text.complexity',
    });
  });

  it('runs qlty init and retries check once when init is required', async () => {
    mockedSpawnAsync
      .mockResolvedValueOnce({
        stdout: '',
        stderr: 'Project not initialized. Please run qlty init before qlty check.',
        exitCode: 2,
        timedOut: false,
      })
      .mockResolvedValueOnce({
        stdout: 'Initialized',
        stderr: '',
        exitCode: 0,
        timedOut: false,
      })
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          runs: [
            {
              results: [
                {
                  ruleId: 'qlty/security/rule',
                  level: 'warning',
                  message: { text: 'security issue' },
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: 'src/app.ts' },
                        region: { startLine: 9, startColumn: 1 },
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

    const runner = new QltyRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/app.ts'], '/repo', 30_000);

    expect(mockedSpawnAsync).toHaveBeenCalledTimes(3);
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      1,
      '/usr/bin/qlty',
      ['check', '--sarif', '--no-progress', 'src/app.ts'],
      { cwd: '/repo', timeout: 30_000 }
    );
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      2,
      '/usr/bin/qlty',
      ['init'],
      { cwd: '/repo', timeout: 30_000 }
    );
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      3,
      '/usr/bin/qlty',
      ['check', '--sarif', '--no-progress', 'src/app.ts'],
      { cwd: '/repo', timeout: 30_000 }
    );
    expect(result.findings).toHaveLength(1);
  });

  it('accepts qlty init with non-zero exit when config file was created', async () => {
    existsSyncSpy.mockImplementation((targetPath: PathLike) =>
      String(targetPath).endsWith('/.qlty/qlty.toml')
    );

    mockedSpawnAsync
      .mockResolvedValueOnce({
        stdout: '',
        stderr: 'Qlty must be set up in this repository. Try: qlty init',
        exitCode: 99,
        timedOut: false,
      })
      .mockResolvedValueOnce({
        stdout: 'initialized with warning',
        stderr: 'IO error: not a terminal',
        exitCode: 99,
        timedOut: false,
      })
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          runs: [
            {
              results: [
                {
                  ruleId: 'qlty/style/rule',
                  level: 'warning',
                  message: { text: 'format issue' },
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

    const runner = new QltyRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/app.ts'], '/repo', 30_000);

    expect(mockedSpawnAsync).toHaveBeenCalledTimes(3);
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      1,
      '/usr/bin/qlty',
      ['check', '--sarif', '--no-progress', 'src/app.ts'],
      { cwd: '/repo', timeout: 30_000 }
    );
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(2, '/usr/bin/qlty', ['init'], {
      cwd: '/repo',
      timeout: 30_000,
    });
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      3,
      '/usr/bin/qlty',
      ['check', '--sarif', '--no-progress', 'src/app.ts'],
      { cwd: '/repo', timeout: 30_000 }
    );
    expect(result.findings).toHaveLength(1);
  });

  it('returns empty findings when qlty init fails and does not throw', async () => {
    mockedSpawnAsync
      .mockResolvedValueOnce({
        stdout: '',
        stderr: 'Project is not initialized. Run qlty init',
        exitCode: 2,
        timedOut: false,
      })
      .mockResolvedValueOnce({
        stdout: '',
        stderr: 'init failed',
        exitCode: 1,
        timedOut: false,
      });

    const runner = new QltyRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/app.ts'], '/repo', 20_000);

    expect(mockedSpawnAsync).toHaveBeenCalledTimes(2);
    expect(result.findings).toEqual([]);
    expect(result.rawOutput.exitCode).toBe(2);
  });

  it('maps category and severity combinations deterministically', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        runs: [
          {
            tool: {
              driver: {
                rules: [
                  { id: 'rule.maintainability', properties: { tags: ['maintainability'] } },
                  { id: 'rule.correctness', properties: { tags: ['correctness'] } },
                  { id: 'rule.style', properties: { tags: ['formatting'] } },
                ],
              },
            },
            results: [
              {
                ruleId: 'rule.maintainability',
                level: 'error',
                message: { text: 'Maintainability issue' },
                locations: [{ physicalLocation: { artifactLocation: { uri: 'src/a.ts' }, region: { startLine: 1, startColumn: 1 } } }],
              },
              {
                ruleId: 'rule.correctness',
                level: 'note',
                message: { text: 'Correctness note' },
                locations: [{ physicalLocation: { artifactLocation: { uri: 'src/b.ts' }, region: { startLine: 2, startColumn: 2 } } }],
              },
              {
                ruleId: 'rule.style',
                level: 'none',
                message: { text: 'Formatting info' },
                locations: [{ physicalLocation: { artifactLocation: { uri: 'src/c.ts' }, region: { startLine: 3, startColumn: 3 } } }],
              },
              {
                ruleId: 'rule.unknown',
                level: 'warning',
                message: { text: 'duplication detected in block' },
                locations: [{ physicalLocation: { artifactLocation: { uri: 'src/d.ts' }, region: { startLine: 4, startColumn: 4 } } }],
              },
            ],
          },
        ],
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const runner = new QltyRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'], '/repo', 10_000);

    expect(result.findings.map((finding) => finding.severity)).toEqual([
      'error',
      'info',
      'info',
      'warning',
    ]);
    expect(result.findings.map((finding) => finding.category)).toEqual([
      'quality',
      'bug',
      'style',
      'duplication',
    ]);
  });

  it('sets fixable when SARIF fixes or fixable property is present', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        runs: [
          {
            results: [
              {
                ruleId: 'rule.with.fixes',
                level: 'warning',
                message: { text: 'Fix available' },
                fixes: [{}],
                locations: [{ physicalLocation: { artifactLocation: { uri: 'src/a.ts' }, region: { startLine: 1, startColumn: 1 } } }],
              },
              {
                ruleId: 'rule.fixable.flag',
                level: 'warning',
                message: { text: 'Property fixable' },
                properties: { fixable: true },
                locations: [{ physicalLocation: { artifactLocation: { uri: 'src/b.ts' }, region: { startLine: 2, startColumn: 1 } } }],
              },
            ],
          },
        ],
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const runner = new QltyRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/a.ts', 'src/b.ts'], '/repo', 10_000);

    expect(result.findings).toHaveLength(2);
    expect(result.findings[0].fixable).toBe(true);
    expect(result.findings[1].fixable).toBe(true);
  });

  it('runs qlty install and retries check when initial check has zero findings', async () => {
    mockedSpawnAsync
      .mockResolvedValueOnce({
        stdout: JSON.stringify({ runs: [{ results: [] }] }),
        stderr: '',
        exitCode: 0,
        timedOut: false,
      })
      .mockResolvedValueOnce({
        stdout: 'installed',
        stderr: '',
        exitCode: 0,
        timedOut: false,
      })
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          runs: [
            {
              results: [
                {
                  ruleId: 'qlty/style/rule',
                  level: 'note',
                  message: { text: 'format issue' },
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
        exitCode: 0,
        timedOut: false,
      });

    const runner = new QltyRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/app.ts'], '/repo-bootstrap', 30_000);

    expect(mockedSpawnAsync).toHaveBeenCalledTimes(3);
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      1,
      '/usr/bin/qlty',
      ['check', '--sarif', '--no-progress', 'src/app.ts'],
      { cwd: '/repo-bootstrap', timeout: 30_000 }
    );
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      2,
      '/usr/bin/qlty',
      ['install'],
      { cwd: '/repo-bootstrap', timeout: 30_000 }
    );
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      3,
      '/usr/bin/qlty',
      ['check', '--sarif', '--no-progress', 'src/app.ts'],
      { cwd: '/repo-bootstrap', timeout: 30_000 }
    );
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      runnerId: 'qlty-check',
      ruleId: 'qlty/style/rule',
    });
  });

  it('runs qlty install and retries check when initial check is non-zero with zero findings', async () => {
    mockedSpawnAsync
      .mockResolvedValueOnce({
        stdout: JSON.stringify({ runs: [{ results: [] }] }),
        stderr: 'plugin setup incomplete',
        exitCode: 2,
        timedOut: false,
      })
      .mockResolvedValueOnce({
        stdout: 'installed',
        stderr: '',
        exitCode: 0,
        timedOut: false,
      })
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          runs: [
            {
              results: [
                {
                  ruleId: 'qlty/security/rule',
                  level: 'warning',
                  message: { text: 'security issue' },
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: 'src/app.ts' },
                        region: { startLine: 12, startColumn: 3 },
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

    const runner = new QltyRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/app.ts'], '/repo-bootstrap-nonzero', 30_000);

    expect(mockedSpawnAsync).toHaveBeenCalledTimes(3);
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      1,
      '/usr/bin/qlty',
      ['check', '--sarif', '--no-progress', 'src/app.ts'],
      { cwd: '/repo-bootstrap-nonzero', timeout: 30_000 }
    );
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      2,
      '/usr/bin/qlty',
      ['install'],
      { cwd: '/repo-bootstrap-nonzero', timeout: 30_000 }
    );
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      3,
      '/usr/bin/qlty',
      ['check', '--sarif', '--no-progress', 'src/app.ts'],
      { cwd: '/repo-bootstrap-nonzero', timeout: 30_000 }
    );
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      runnerId: 'qlty-check',
      ruleId: 'qlty/security/rule',
    });
  });
});
