import { describe, it, expect } from 'vitest';
import { spawnAsync } from '../spawn-helper';

describe('spawnAsync', () => {
  it('should capture stdout from a successful command', async () => {
    const result = await spawnAsync('echo', ['hello world']);
    expect(result.stdout.trim()).toBe('hello world');
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
  });

  it('should capture stderr', async () => {
    const result = await spawnAsync('sh', ['-c', 'echo error >&2']);
    expect(result.stderr.trim()).toBe('error');
    expect(result.exitCode).toBe(0);
  });

  it('should return non-zero exit code without rejecting', async () => {
    const result = await spawnAsync('sh', ['-c', 'exit 42']);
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
    const result = await spawnAsync('sleep', ['10'], { timeout: 200 });
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
  }, 10_000);

  it('should respect cwd option', async () => {
    const result = await spawnAsync('pwd', [], { cwd: '/tmp' });
    // macOS may resolve /tmp to /private/tmp
    expect(result.stdout.trim()).toMatch(/\/tmp$/);
    expect(result.exitCode).toBe(0);
  });

  it('should handle large output without crashing', async () => {
    // Generate ~100KB of output
    const result = await spawnAsync('sh', [
      '-c',
      'for i in $(seq 1 1000); do echo "line $i: padding data for buffer test"; done',
    ]);
    expect(result.stdout.length).toBeGreaterThan(10000);
    expect(result.exitCode).toBe(0);
  });

  it('should truncate output at maxBuffer', async () => {
    const result = await spawnAsync(
      'sh',
      ['-c', 'for i in $(seq 1 10000); do echo "line $i"; done'],
      { maxBuffer: 1024 }
    );
    expect(result.stdout.length).toBeLessThanOrEqual(1024);
    expect(result.exitCode).toBe(0);
  });
});
