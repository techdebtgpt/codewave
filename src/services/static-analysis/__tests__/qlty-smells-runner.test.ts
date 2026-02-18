import fs, { PathLike } from 'fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoggerService } from '../../../common/logger';
import { SilentTransport } from '../../../common/logger/transports/silent.transport';
import { QltySmellsRunner } from '../qlty-smells-runner';
import { spawnAsync } from '../spawn-helper';

vi.mock('../spawn-helper', () => ({
  spawnAsync: vi.fn(),
}));

const mockedSpawnAsync = vi.mocked(spawnAsync);
let existsSyncSpy: ReturnType<typeof vi.spyOn>;

describe('QltySmellsRunner', () => {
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

  it('executes qlty smells with expected defaults', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        runs: [
          {
            results: [
              {
                ruleId: 'qlty:function-complexity',
                level: 'warning',
                message: { text: 'Function with high complexity (count = 20): fn' },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: 'src/app.ts' },
                      region: { startLine: 12, startColumn: 2 },
                    },
                  },
                ],
                taxa: [{ id: 'structure', name: 'structure' }],
              },
            ],
          },
        ],
      }),
      stderr: '',
      exitCode: 1,
      timedOut: false,
    });

    const runner = new QltySmellsRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/app.ts'], '/repo', 20_000);

    expect(mockedSpawnAsync).toHaveBeenCalledWith(
      '/usr/bin/qlty',
      ['smells', '--sarif', '--quiet', '--no-snippets', 'src/app.ts'],
      { cwd: '/repo', timeout: 20_000 }
    );
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      source: 'qlty',
      runnerId: 'qlty-smells',
      category: 'complexity',
      severity: 'warning',
    });
  });

  it('adds --no-duplication when includeDuplication is false', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({ runs: [{ results: [] }] }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const runner = new QltySmellsRunner('/usr/bin/qlty', { includeDuplication: false });
    await runner.scan(['src/app.ts'], '/repo', 10_000);

    expect(mockedSpawnAsync).toHaveBeenCalledWith(
      '/usr/bin/qlty',
      ['smells', '--sarif', '--quiet', '--no-snippets', '--no-duplication', 'src/app.ts'],
      { cwd: '/repo', timeout: 10_000 }
    );
  });

  it('returns empty findings when smells times out', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: '',
      stderr: 'timed out',
      exitCode: null,
      timedOut: true,
    });

    const runner = new QltySmellsRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/app.ts'], '/repo', 500);

    expect(result.findings).toEqual([]);
    expect(result.rawOutput.timedOut).toBe(true);
  });

  it('runs qlty init and retries smells once when init is required', async () => {
    mockedSpawnAsync
      .mockResolvedValueOnce({
        stdout: '',
        stderr: 'Project not initialized. Please run qlty init before qlty smells.',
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
                  ruleId: 'qlty:file-complexity',
                  level: 'warning',
                  message: { text: 'High total complexity (count = 70)' },
                  taxa: [{ id: 'structure', name: 'structure' }],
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

    const runner = new QltySmellsRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/app.ts'], '/repo', 30_000);

    expect(mockedSpawnAsync).toHaveBeenCalledTimes(3);
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      1,
      '/usr/bin/qlty',
      ['smells', '--sarif', '--quiet', '--no-snippets', 'src/app.ts'],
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
      ['smells', '--sarif', '--quiet', '--no-snippets', 'src/app.ts'],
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

    const runner = new QltySmellsRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/app.ts'], '/repo', 20_000);

    expect(mockedSpawnAsync).toHaveBeenCalledTimes(2);
    expect(result.findings).toEqual([]);
    expect(result.rawOutput.exitCode).toBe(2);
  });

  it('accepts qlty init with non-zero exit when config file was created', async () => {
    existsSyncSpy.mockImplementation((targetPath: PathLike) =>
      String(targetPath).endsWith('/.qlty/qlty.toml')
    );

    mockedSpawnAsync
      .mockResolvedValueOnce({
        stdout: '',
        stderr: 'No qlty config file found. Try running `qlty init`',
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
                  ruleId: 'qlty:file-complexity',
                  level: 'warning',
                  message: { text: 'High total complexity (count = 70)' },
                  taxa: [{ id: 'structure', name: 'structure' }],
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

    const runner = new QltySmellsRunner('/usr/bin/qlty');
    const result = await runner.scan(['src/app.ts'], '/repo', 20_000);

    expect(mockedSpawnAsync).toHaveBeenCalledTimes(3);
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      1,
      '/usr/bin/qlty',
      ['smells', '--sarif', '--quiet', '--no-snippets', 'src/app.ts'],
      { cwd: '/repo', timeout: 20_000 }
    );
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(2, '/usr/bin/qlty', ['init'], {
      cwd: '/repo',
      timeout: 20_000,
    });
    expect(mockedSpawnAsync).toHaveBeenNthCalledWith(
      3,
      '/usr/bin/qlty',
      ['smells', '--sarif', '--quiet', '--no-snippets', 'src/app.ts'],
      { cwd: '/repo', timeout: 20_000 }
    );
    expect(result.findings).toHaveLength(1);
  });
});
