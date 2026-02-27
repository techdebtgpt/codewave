import { spawn } from 'child_process';

export interface SpawnResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
}

const DEFAULT_TIMEOUT = 60_000;
const DEFAULT_MAX_BUFFER = 10 * 1024 * 1024; // 10MB

/**
 * Execute a command asynchronously with timeout.
 * Kills process on timeout. Always resolves (never rejects) —
 * callers decide if non-zero exit code is an error.
 */
export function spawnAsync(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    timeout?: number;
    maxBuffer?: number;
  } = {}
): Promise<SpawnResult> {
  const { cwd, timeout = DEFAULT_TIMEOUT, maxBuffer = DEFAULT_MAX_BUFFER } = options;

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let killed = false;
    let closed = false;

    const child = spawn(command, args, {
      cwd,
      stdio: 'pipe',
      // No shell — explicit args prevent command injection
    });

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < maxBuffer) {
        stdout += chunk.toString();
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < maxBuffer) {
        stderr += chunk.toString();
      }
    });

    let forceKillTimer: NodeJS.Timeout | undefined;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      killed = true;
      child.kill('SIGTERM');
      // Force kill after 5s if SIGTERM doesn't work
      forceKillTimer = setTimeout(() => {
        if (!closed) {
          child.kill('SIGKILL');
        }
      }, 5000);
    }, timeout);

    child.on('close', (code) => {
      closed = true;
      clearTimeout(timeoutTimer);
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
      }
      resolve({
        stdout: stdout.slice(0, maxBuffer),
        stderr: stderr.slice(0, maxBuffer),
        exitCode: killed ? null : code,
        timedOut,
      });
    });

    child.on('error', (err) => {
      closed = true;
      clearTimeout(timeoutTimer);
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
      }
      resolve({
        stdout,
        stderr: stderr || err.message,
        exitCode: null,
        timedOut: false,
      });
    });
  });
}
