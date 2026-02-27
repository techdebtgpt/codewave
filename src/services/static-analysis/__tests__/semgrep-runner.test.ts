import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoggerService } from '../../../common/logger';
import { SilentTransport } from '../../../common/logger/transports/silent.transport';
import { SemgrepRunner } from '../semgrep-runner';
import { spawnAsync } from '../spawn-helper';

vi.mock('../spawn-helper', () => ({
  spawnAsync: vi.fn(),
}));

const mockedSpawnAsync = vi.mocked(spawnAsync);

describe('SemgrepRunner', () => {
  beforeEach(() => {
    mockedSpawnAsync.mockReset();
    LoggerService.setTransport(new SilentTransport());
    LoggerService.setLevel('debug');
  });

  afterEach(() => {
    LoggerService.resetForTests();
  });

  it('maps valid Semgrep JSON output to unified findings', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        results: [
          {
            check_id: 'javascript.express.security.audit.xss.mustache-escape',
            path: 'src/routes/user.ts',
            start: { line: 45, col: 10 },
            extra: {
              message: 'Potential XSS vulnerability',
              severity: 'WARNING',
              metadata: {
                category: 'security',
                cwe: ['CWE-79'],
                owasp: ['A03:2021'],
              },
            },
          },
        ],
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const runner = new SemgrepRunner('/usr/bin/semgrep', ['auto', 'p/security-audit']);
    const result = await runner.scan(['src/routes/user.ts'], '/repo', 60_000);

    expect(mockedSpawnAsync).toHaveBeenCalledWith(
      '/usr/bin/semgrep',
      [
        'scan',
        '--json',
        '--quiet',
        '--oss-only',
        '--config',
        'auto',
        '--config',
        'p/security-audit',
        'src/routes/user.ts',
      ],
      { cwd: '/repo', timeout: 60_000 }
    );

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toEqual({
      source: 'semgrep',
      runnerId: 'semgrep',
      file: 'src/routes/user.ts',
      line: 45,
      column: 10,
      message: 'Potential XSS vulnerability',
      severity: 'warning',
      category: 'security',
      ruleId: 'javascript.express.security.audit.xss.mustache-escape',
      cwe: ['CWE-79'],
      owasp: ['A03:2021'],
    });
    expect(result.rawOutput.exitCode).toBe(0);
  });

  it('parses findings when Semgrep exits with code 1', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        results: [
          {
            check_id: 'generic.security.rule',
            path: 'src/auth.ts',
            start: { line: 10, col: 3 },
            extra: { message: 'Issue', severity: 'ERROR', metadata: {} },
          },
        ],
      }),
      stderr: '',
      exitCode: 1,
      timedOut: false,
    });

    const runner = new SemgrepRunner('/usr/bin/semgrep', ['auto']);
    const result = await runner.scan(['src/auth.ts'], '/repo', 30_000);

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].severity).toBe('error');
    expect(result.rawOutput.exitCode).toBe(1);
  });

  it('returns empty findings for empty Semgrep results', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({ results: [] }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const runner = new SemgrepRunner('/usr/bin/semgrep', ['auto']);
    const result = await runner.scan(['src/a.ts'], '/repo', 5_000);
    expect(result.findings).toEqual([]);
  });

  it('returns empty findings on malformed JSON without throwing', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: '{invalid-json',
      stderr: '',
      exitCode: 2,
      timedOut: false,
    });

    const runner = new SemgrepRunner('/usr/bin/semgrep', ['auto']);
    await expect(runner.scan(['src/a.ts'], '/repo', 5_000)).resolves.toMatchObject({
      findings: [],
      rawOutput: {
        exitCode: 2,
      },
    });
  });

  it('returns empty findings when process timed out', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        results: [
          {
            check_id: 'rule',
            path: 'src/a.ts',
            start: { line: 1, col: 1 },
            extra: { message: 'x', severity: 'WARNING' },
          },
        ],
      }),
      stderr: 'timeout',
      exitCode: null,
      timedOut: true,
    });

    const runner = new SemgrepRunner('/usr/bin/semgrep', ['auto']);
    const result = await runner.scan(['src/a.ts'], '/repo', 1_000);

    expect(result.findings).toEqual([]);
    expect(result.rawOutput.timedOut).toBe(true);
  });

  it('maps severities and category derivation as expected', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        results: [
          {
            check_id: 'my.security.audit.rule',
            path: 'src/one.ts',
            start: { line: 1, col: 1 },
            extra: { message: 'a', severity: 'ERROR', metadata: {} },
          },
          {
            check_id: 'my.correctness.rule',
            path: 'src/two.ts',
            start: { line: 2, col: 2 },
            extra: { message: 'b', severity: 'INFO', metadata: {} },
          },
          {
            check_id: 'my.style.rule',
            path: 'src/three.ts',
            start: { line: 3, col: 3 },
            extra: {
              message: 'c',
              severity: 'UNKNOWN',
              metadata: { category: 'duplication' },
            },
          },
          {
            check_id: 'my.unmapped.rule',
            path: 'src/four.ts',
            start: { line: 4, col: 4 },
            extra: { message: 'd', severity: 'WARNING', metadata: {} },
          },
        ],
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const runner = new SemgrepRunner('/usr/bin/semgrep', ['auto']);
    const result = await runner.scan(
      ['src/one.ts', 'src/two.ts', 'src/three.ts', 'src/four.ts'],
      '/repo',
      5_000
    );

    expect(result.findings.map((f) => f.severity)).toEqual([
      'error',
      'info',
      'warning',
      'warning',
    ]);
    expect(result.findings.map((f) => f.category)).toEqual([
      'security',
      'bug',
      'duplication',
      'security',
    ]);
  });

  it('returns empty findings when output shape is unexpected', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({ foo: 'bar' }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const runner = new SemgrepRunner('/usr/bin/semgrep', ['auto']);
    const result = await runner.scan(['src/x.ts'], '/repo', 5_000);
    expect(result.findings).toEqual([]);
  });

  it('short-circuits when no files are provided', async () => {
    const runner = new SemgrepRunner('/usr/bin/semgrep', ['auto']);
    const result = await runner.scan([], '/repo', 5_000);

    expect(mockedSpawnAsync).not.toHaveBeenCalled();
    expect(result).toEqual({
      findings: [],
      rawOutput: {
        stdout: '',
        stderr: '',
        exitCode: 0,
        timedOut: false,
      },
    });
  });

  it('uses fallback defaults for incomplete finding fields', async () => {
    mockedSpawnAsync.mockResolvedValue({
      stdout: JSON.stringify({
        results: [
          {
            check_id: '',
            path: '',
            start: {},
            extra: {
              message: '',
              severity: '',
              metadata: {
                cwe: ['CWE-89', 99],
                owasp: ['A01:2021', null],
              },
            },
          },
        ],
      }),
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    const runner = new SemgrepRunner('/usr/bin/semgrep', ['auto']);
    const result = await runner.scan(['src/fallback.ts'], '/repo', 5_000);

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: 'unknown.semgrep.rule',
      file: 'unknown.file',
      line: 1,
      column: 1,
      message: 'Semgrep finding',
      severity: 'warning',
      cwe: ['CWE-89'],
      owasp: ['A01:2021'],
    });
  });
});
