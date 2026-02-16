import fs from 'fs';
import os from 'os';
import path from 'path';
import * as childProcess from 'child_process';
import { LoggerService } from '../../common/logger';
import { ToolAvailability, ToolStatus } from './types';

const STATIC_ANALYSIS_LOG_CATEGORY = 'static-analysis';

interface InstallResult {
  success: boolean;
  executable: string | null;
  error?: string;
}

type CommandRunner = (
  command: string,
  args: string[]
) => childProcess.SpawnSyncReturns<string>;

export class ToolInstaller {
  private static readonly AUTO_INSTALL_CACHE_KEY = 'auto-install-enabled';
  private static readonly NO_AUTO_INSTALL_CACHE_KEY = 'auto-install-disabled';
  private static readonly defaultCommandRunner: CommandRunner = (command, args) => {
    return childProcess.spawnSync(command, args, {
      stdio: 'pipe',
      encoding: 'utf-8',
    });
  };

  private static commandRunner: CommandRunner = ToolInstaller.defaultCommandRunner;
  private static cachedAvailabilityByMode: Map<string, ToolAvailability> = new Map();
  private static inFlightAvailabilityByMode: Map<string, Promise<ToolAvailability>> = new Map();

  /**
   * Test helper to clear process-level cache between tests.
   */
  static resetForTests(): void {
    ToolInstaller.cachedAvailabilityByMode.clear();
    ToolInstaller.inFlightAvailabilityByMode.clear();
    ToolInstaller.commandRunner = ToolInstaller.defaultCommandRunner;
  }

  /**
   * Test helper to replace command execution behavior.
   */
  static setCommandRunnerForTests(runner: CommandRunner | null): void {
    ToolInstaller.commandRunner = runner ?? ToolInstaller.defaultCommandRunner;
  }

  static findExecutable(toolName: string): string | null {
    const systemExecutable = ToolInstaller.findInSystemPath(toolName);
    if (systemExecutable && ToolInstaller.isToolInstalled(systemExecutable).installed) {
      return systemExecutable;
    }

    const managedExecutable = ToolInstaller.getManagedExecutablePath(toolName);
    if (ToolInstaller.fileExists(managedExecutable) && ToolInstaller.isToolInstalled(managedExecutable).installed) {
      return managedExecutable;
    }

    return null;
  }

  static isToolInstalled(executablePath: string): { installed: boolean; version?: string } {
    const result = childProcess.spawnSync(executablePath, ['--version'], {
      stdio: 'pipe',
      encoding: 'utf-8',
    });

    if (result.error || result.status !== 0) {
      return { installed: false };
    }

    const version = ToolInstaller.extractVersion(result.stdout, result.stderr);
    return version ? { installed: true, version } : { installed: true };
  }

  static installSemgrep(): InstallResult {
    LoggerService.info('Semgrep not found. Attempting install...', {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });

    ToolInstaller.ensureDirectory(ToolInstaller.getBinDir());

    const venvPath = ToolInstaller.getVenvDir();
    const isWindows = process.platform === 'win32';
    const pythonCandidates = isWindows ? ['py', 'python'] : ['python3', 'python'];

    let venvCreated = false;
    let venvCreateError = '';

    for (const pythonCmd of pythonCandidates) {
      const createResult = ToolInstaller.runCommand(pythonCmd, ['-m', 'venv', venvPath]);
      if (createResult.status === 0 && !createResult.error) {
        venvCreated = true;
        break;
      }
      venvCreateError = ToolInstaller.formatCommandError(
        pythonCmd,
        ['-m', 'venv', venvPath],
        createResult
      );
    }

    if (venvCreated) {
      const pipPath = path.join(venvPath, isWindows ? 'Scripts' : 'bin', isWindows ? 'pip.exe' : 'pip');
      const semgrepPath = path.join(
        venvPath,
        isWindows ? 'Scripts' : 'bin',
        isWindows ? 'semgrep.exe' : 'semgrep'
      );

      const installResult = ToolInstaller.runCommand(pipPath, ['install', 'semgrep']);
      if (installResult.status === 0 && !installResult.error && ToolInstaller.fileExists(semgrepPath)) {
        const managedExecutable = ToolInstaller.getManagedExecutablePath('semgrep');
        ToolInstaller.linkOrCopyExecutable(semgrepPath, managedExecutable);

        if (ToolInstaller.isToolInstalled(managedExecutable).installed) {
          LoggerService.info(`Semgrep installed at ${managedExecutable}`, {
            category: STATIC_ANALYSIS_LOG_CATEGORY,
          });
          return { success: true, executable: managedExecutable };
        }

        if (ToolInstaller.isToolInstalled(semgrepPath).installed) {
          LoggerService.info(`Semgrep installed at ${semgrepPath}`, {
            category: STATIC_ANALYSIS_LOG_CATEGORY,
          });
          return { success: true, executable: semgrepPath };
        }
      }

      const installError = ToolInstaller.formatCommandError(pipPath, ['install', 'semgrep'], installResult);
      LoggerService.warn(`Semgrep venv install failed: ${installError}`, {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
    } else {
      LoggerService.warn(`Semgrep venv creation failed: ${venvCreateError}`, {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
    }

    // Fallback: attempt user-level pip install.
    const fallback = ToolInstaller.installSemgrepWithUserPip();
    if (fallback.success) {
      return fallback;
    }

    return {
      success: false,
      executable: null,
      error: fallback.error || venvCreateError || 'Failed to install Semgrep',
    };
  }

  static installQlty(): InstallResult {
    LoggerService.info('Qlty not found. Attempting install...', {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });

    ToolInstaller.ensureDirectory(ToolInstaller.getBinDir());

    const installCommand = process.platform === 'win32'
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

    const installResult = ToolInstaller.runCommand(installCommand.cmd, installCommand.args);
    if (installResult.status !== 0 || installResult.error) {
      return {
        success: false,
        executable: null,
        error: ToolInstaller.formatCommandError(installCommand.cmd, installCommand.args, installResult),
      };
    }

    const discoveredExecutable = ToolInstaller.findExecutable('qlty')
      || ToolInstaller.findExecutableAt(path.join(os.homedir(), '.qlty', 'bin', ToolInstaller.binaryName('qlty')))
      || ToolInstaller.findExecutableAt(path.join(os.homedir(), '.local', 'bin', ToolInstaller.binaryName('qlty')));

    if (!discoveredExecutable) {
      return {
        success: false,
        executable: null,
        error: 'Qlty installer completed, but executable was not found in PATH or known install locations.',
      };
    }

    const managedExecutable = ToolInstaller.getManagedExecutablePath('qlty');
    ToolInstaller.linkOrCopyExecutable(discoveredExecutable, managedExecutable);
    if (ToolInstaller.isToolInstalled(managedExecutable).installed) {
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

  static async ensureAvailable(autoInstall: boolean): Promise<ToolAvailability> {
    const cacheKey = ToolInstaller.getAvailabilityCacheKey(autoInstall);

    const cachedAvailability = ToolInstaller.cachedAvailabilityByMode.get(cacheKey);
    if (cachedAvailability) {
      return cachedAvailability;
    }

    const inFlightAvailability = ToolInstaller.inFlightAvailabilityByMode.get(cacheKey);
    if (inFlightAvailability) {
      return inFlightAvailability;
    }

    const availabilityPromise = Promise.resolve(ToolInstaller.computeAvailability(autoInstall))
      .then((availability) => {
        ToolInstaller.cachedAvailabilityByMode.set(cacheKey, availability);
        return availability;
      })
      .finally(() => {
        ToolInstaller.inFlightAvailabilityByMode.delete(cacheKey);
      });

    ToolInstaller.inFlightAvailabilityByMode.set(cacheKey, availabilityPromise);
    return availabilityPromise;
  }

  private static getAvailabilityCacheKey(autoInstall: boolean): string {
    return autoInstall
      ? ToolInstaller.AUTO_INSTALL_CACHE_KEY
      : ToolInstaller.NO_AUTO_INSTALL_CACHE_KEY;
  }

  private static computeAvailability(autoInstall: boolean): ToolAvailability {
    return {
      semgrep: ToolInstaller.resolveTool('semgrep', autoInstall),
      qlty: ToolInstaller.resolveTool('qlty', autoInstall),
    };
  }

  private static resolveTool(toolName: 'semgrep' | 'qlty', autoInstall: boolean): ToolStatus {
    const existing = ToolInstaller.findExecutable(toolName);
    if (existing) {
      return {
        available: true,
        executable: existing,
        installedNow: false,
      };
    }

    if (!autoInstall) {
      return {
        available: false,
        executable: null,
        installedNow: false,
        error: `${toolName} is not available and auto-install is disabled.`,
      };
    }

    const installResult = toolName === 'semgrep'
      ? ToolInstaller.installSemgrep()
      : ToolInstaller.installQlty();

    if (installResult.success && installResult.executable) {
      return {
        available: true,
        executable: installResult.executable,
        installedNow: true,
      };
    }

    return {
      available: false,
      executable: null,
      installedNow: false,
      error: installResult.error || `Failed to install ${toolName}`,
    };
  }

  private static installSemgrepWithUserPip(): InstallResult {
    const fallbackCommands = process.platform === 'win32'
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
      const result = ToolInstaller.runCommand(fallback.cmd, fallback.args);
      if (result.status === 0 && !result.error) {
        const detected = ToolInstaller.findExecutable('semgrep');
        if (detected) {
          LoggerService.info(`Semgrep installed via fallback at ${detected}`, {
            category: STATIC_ANALYSIS_LOG_CATEGORY,
          });
          return { success: true, executable: detected };
        }
      }
      lastError = ToolInstaller.formatCommandError(fallback.cmd, fallback.args, result);
    }

    return {
      success: false,
      executable: null,
      error: lastError || 'Fallback semgrep install failed',
    };
  }

  private static findInSystemPath(toolName: string): string | null {
    const lookupCommand = process.platform === 'win32' ? 'where' : 'which';
    const result = ToolInstaller.runCommand(lookupCommand, [toolName]);

    if (result.error || result.status !== 0) {
      return null;
    }

    const candidates = String(result.stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    for (const candidate of candidates) {
      if (ToolInstaller.findExecutableAt(candidate)) {
        return candidate;
      }
    }

    return null;
  }

  private static runCommand(command: string, args: string[]): childProcess.SpawnSyncReturns<string> {
    return ToolInstaller.commandRunner(command, args);
  }

  private static extractVersion(stdout?: string, stderr?: string): string | undefined {
    const combined = `${stdout || ''}\n${stderr || ''}`
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    return combined || undefined;
  }

  private static formatCommandError(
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

  private static ensureDirectory(targetDir: string): void {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  private static fileExists(targetPath: string): boolean {
    try {
      return fs.existsSync(targetPath);
    } catch {
      return false;
    }
  }

  private static findExecutableAt(targetPath: string): string | null {
    return ToolInstaller.fileExists(targetPath) ? targetPath : null;
  }

  private static linkOrCopyExecutable(sourcePath: string, targetPath: string): void {
    ToolInstaller.ensureDirectory(path.dirname(targetPath));
    if (ToolInstaller.fileExists(targetPath)) {
      fs.rmSync(targetPath, { force: true });
    }

    try {
      fs.symlinkSync(sourcePath, targetPath);
    } catch {
      fs.copyFileSync(sourcePath, targetPath);
      fs.chmodSync(targetPath, 0o755);
    }
  }

  private static getToolsDir(): string {
    const override = process.env.CODEWAVE_TOOLS_DIR;
    if (override && override.trim().length > 0) {
      return path.resolve(override);
    }
    return path.join(os.homedir(), '.codewave', 'tools');
  }

  private static getBinDir(): string {
    return path.join(ToolInstaller.getToolsDir(), 'bin');
  }

  private static getVenvDir(): string {
    return path.join(ToolInstaller.getToolsDir(), 'semgrep-venv');
  }

  private static getManagedExecutablePath(toolName: string): string {
    return path.join(ToolInstaller.getBinDir(), ToolInstaller.binaryName(toolName));
  }

  private static binaryName(toolName: string): string {
    return process.platform === 'win32' ? `${toolName}.exe` : toolName;
  }
}
