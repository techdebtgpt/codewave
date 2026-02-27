import { describe, it, expect } from 'vitest';
import { spawnAsync } from '../spawn-helper';
import path from 'path';

describe('spawnAsync', () => {
  it('should capture stdout from a successful command', async () => {
    const result = await spawnAsync(process.execPath, ['-e', 'console.log("hello world")']);
    expect(result.stdout.trim()).toBe('hello world');
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
  });

  it('should capture stderr', async () => {
    const result = await spawnAsync(process.execPath, ['-e', 'console.error("error")']);
    expect(result.stderr.trim()).toBe('error');
    expect(result.exitCode).toBe(0);
  });

  it('should return non-zero exit code without rejecting', async () => {
    const result = await spawnAsync(process.execPath, ['-e', 'process.exit(42)']);
    expect(result.exitCode).toBe(42);
    expect(result.timedOut).toBe(false);
  });

  it('should resolve with error info for non-existent command', async () => {
    const result = await spawnAsync('nonexistent-command-xyz', []);
    expect(result.exitCode).toBeNull();
    expect(result.stderr).toBeTruthy();
    expect(result.timedOut).toBe(false);
  });

  it('should kill process on timeout', async () => {
    const result = await spawnAsync(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      timeout: 200,
    });
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
  }, 10_000);

  it('should respect cwd option', async () => {
    const cwd = process.platform === 'win32' ? process.cwd() : '/tmp';
    const result = await spawnAsync(process.execPath, ['-e', 'console.log(process.cwd())'], { cwd });
    const actual = result.stdout.trim();
    const matchesRealPath =
      actual === cwd ||
      path.resolve(actual) === path.resolve(cwd) ||
      (process.platform !== 'win32' && path.resolve(actual) === path.resolve('/private/tmp'));
    expect(matchesRealPath).toBe(true);
    expect(result.exitCode).toBe(0);
  });

  it('should handle large output without crashing', async () => {
    const result = await spawnAsync(process.execPath, [
      '-e',
      'for (let i = 1; i <= 1000; i++) console.log(`line ${i}: padding data for buffer test`);',
    ]);
    expect(result.stdout.length).toBeGreaterThan(10000);
    expect(result.exitCode).toBe(0);
  });

  it('should truncate output at maxBuffer', async () => {
    const result = await spawnAsync(process.execPath, ['-e', 'for (let i = 1; i <= 10000; i++) console.log(`line ${i}`);'], {
      maxBuffer: 1024,
    });
    expect(result.stdout.length).toBeLessThanOrEqual(1024);
    expect(result.exitCode).toBe(0);
  });
});
