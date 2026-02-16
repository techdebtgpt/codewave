import fs from 'fs';
import os from 'os';
import path from 'path';
import * as childProcess from 'child_process';
import { LoggerService } from '../../common/logger';
import { ToolInstalledInfo, CommandRunner } from './tool-discovery';
import { ToolPaths } from './tool-paths';

const STATIC_ANALYSIS_LOG_CATEGORY = 'static-analysis';

export interface InstallResult {
  success: boolean;
  executable: string | null;
  error?: string;
}

export interface ToolInstallationDependencies {
  runCommand: CommandRunner;
  isToolInstalled: (executablePath: string) => ToolInstalledInfo;
  findExecutable: (toolName: string) => string | null;
}

export function installSemgrep(deps: ToolInstallationDependencies): InstallResult {
  LoggerService.info('Semgrep not found. Attempting install...', {
    category: STATIC_ANALYSIS_LOG_CATEGORY,
  });

  ensureDirectory(ToolPaths.getBinDir());

  const venvPath = ToolPaths.getVenvDir();
  const isWindows = process.platform === 'win32';
  const pythonCandidates = isWindows ? ['py', 'python'] : ['python3', 'python'];

  let venvCreated = false;
  let venvCreateError = '';

  for (const pythonCmd of pythonCandidates) {
    const createResult = deps.runCommand(pythonCmd, ['-m', 'venv', venvPath]);
    if (createResult.status === 0 && !createResult.error) {
      venvCreated = true;
      break;
    }
    venvCreateError = formatCommandError(
      pythonCmd,
      ['-m', 'venv', venvPath],
      createResult
    );
  }

  if (venvCreated) {
    const pipPath = path.join(
      venvPath,
      isWindows ? 'Scripts' : 'bin',
      isWindows ? 'pip.exe' : 'pip'
    );
    const semgrepPath = path.join(
      venvPath,
      isWindows ? 'Scripts' : 'bin',
      isWindows ? 'semgrep.exe' : 'semgrep'
    );

    const installResult = deps.runCommand(pipPath, ['install', 'semgrep']);
    if (installResult.status === 0 && !installResult.error && fileExists(semgrepPath)) {
      const managedExecutable = ToolPaths.getManagedExecutablePath('semgrep');
      linkOrCopyExecutable(semgrepPath, managedExecutable);

      if (deps.isToolInstalled(managedExecutable).installed) {
        LoggerService.info(`Semgrep installed at ${managedExecutable}`, {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        });
        return { success: true, executable: managedExecutable };
      }

      if (deps.isToolInstalled(semgrepPath).installed) {
        LoggerService.info(`Semgrep installed at ${semgrepPath}`, {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        });
        return { success: true, executable: semgrepPath };
      }
    }

    const installError = formatCommandError(pipPath, ['install', 'semgrep'], installResult);
    LoggerService.warn(`Semgrep venv install failed: ${installError}`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });
  } else {
    LoggerService.warn(`Semgrep venv creation failed: ${venvCreateError}`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });
  }

  // Fallback: attempt user-level pip install.
  const fallback = installSemgrepWithUserPip(deps);
  if (fallback.success) {
    return fallback;
  }

  return {
    success: false,
    executable: null,
    error: fallback.error || venvCreateError || 'Failed to install Semgrep',
  };
}

export function installQlty(deps: ToolInstallationDependencies): InstallResult {
  LoggerService.info('Qlty not found. Attempting install...', {
    category: STATIC_ANALYSIS_LOG_CATEGORY,
  });

  ensureDirectory(ToolPaths.getBinDir());

  const installCommand =
    process.platform === 'win32'
      ? {
          cmd: 'powershell',
          args: [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            'iwr -useb https://qlty.sh | iex',
          ],
        }
      : {
          cmd: 'sh',
          args: ['-c', 'curl -fsSL https://qlty.sh | sh'],
        };

  const installResult = deps.runCommand(installCommand.cmd, installCommand.args);
  if (installResult.status !== 0 || installResult.error) {
    return {
      success: false,
      executable: null,
      error: formatCommandError(installCommand.cmd, installCommand.args, installResult),
    };
  }

  const discoveredExecutable =
    deps.findExecutable('qlty') ||
    findExecutableAt(path.join(os.homedir(), '.qlty', 'bin', ToolPaths.binaryName('qlty'))) ||
    findExecutableAt(path.join(os.homedir(), '.local', 'bin', ToolPaths.binaryName('qlty')));

  if (!discoveredExecutable) {
    return {
      success: false,
      executable: null,
      error:
        'Qlty installer completed, but executable was not found in PATH or known install locations.',
    };
  }

  const managedExecutable = ToolPaths.getManagedExecutablePath('qlty');
  linkOrCopyExecutable(discoveredExecutable, managedExecutable);
  if (deps.isToolInstalled(managedExecutable).installed) {
    LoggerService.info(`Qlty installed at ${managedExecutable}`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });
    return { success: true, executable: managedExecutable };
  }

  LoggerService.info(`Qlty available at ${discoveredExecutable}`, {
    category: STATIC_ANALYSIS_LOG_CATEGORY,
  });
  return { success: true, executable: discoveredExecutable };
}

function installSemgrepWithUserPip(deps: ToolInstallationDependencies): InstallResult {
  const fallbackCommands =
    process.platform === 'win32'
      ? [
          { cmd: 'py', args: ['-m', 'pip', 'install', '--user', 'semgrep'] },
          { cmd: 'pip', args: ['install', '--user', 'semgrep'] },
        ]
      : [
          { cmd: 'pip3', args: ['install', '--user', 'semgrep'] },
          { cmd: 'pip', args: ['install', '--user', 'semgrep'] },
        ];

  let lastError = '';

  for (const fallback of fallbackCommands) {
    const result = deps.runCommand(fallback.cmd, fallback.args);
    if (result.status === 0 && !result.error) {
      const detected = deps.findExecutable('semgrep');
      if (detected) {
        LoggerService.info(`Semgrep installed via fallback at ${detected}`, {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        });
        return { success: true, executable: detected };
      }
    }
    lastError = formatCommandError(fallback.cmd, fallback.args, result);
  }

  return {
    success: false,
    executable: null,
    error: lastError || 'Fallback semgrep install failed',
  };
}

function formatCommandError(
  command: string,
  args: string[],
  result: childProcess.SpawnSyncReturns<string>
): string {
  const stderr = result.stderr ? result.stderr.trim() : '';
  const stdout = result.stdout ? result.stdout.trim() : '';
  if (result.error) {
    return `${command} ${args.join(' ')} failed: ${result.error.message}`;
  }
  if (stderr) {
    return `${command} ${args.join(' ')} failed: ${stderr}`;
  }
  if (stdout) {
    return `${command} ${args.join(' ')} failed: ${stdout}`;
  }
  return `${command} ${args.join(' ')} failed with exit code ${result.status ?? 'unknown'}`;
}

function ensureDirectory(targetDir: string): void {
  fs.mkdirSync(targetDir, { recursive: true });
}

function fileExists(targetPath: string): boolean {
  try {
    return fs.existsSync(targetPath);
  } catch {
    return false;
  }
}

function findExecutableAt(targetPath: string): string | null {
  return fileExists(targetPath) ? targetPath : null;
}

function linkOrCopyExecutable(sourcePath: string, targetPath: string): void {
  ensureDirectory(path.dirname(targetPath));
  if (fileExists(targetPath)) {
    fs.rmSync(targetPath, { force: true });
  }

  try {
    fs.symlinkSync(sourcePath, targetPath);
  } catch {
    fs.copyFileSync(sourcePath, targetPath);
    fs.chmodSync(targetPath, 0o755);
  }
}
