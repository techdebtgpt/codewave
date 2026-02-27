import * as childProcess from 'child_process';
import { LoggerService } from '../../common/logger';
import { ToolAvailability, ToolStatus } from './types';
import {
  findExecutable as resolveExecutable,
  isToolInstalled as checkToolInstalled,
  CommandRunner,
} from './tool-discovery';
import { ToolInstallerCache } from './tool-installer-cache';
import { ToolPaths } from './tool-paths';
import {
  installSemgrep as installSemgrepWorkflow,
  installQlty as installQltyWorkflow,
  InstallResult,
} from './tool-installation';

const STATIC_ANALYSIS_LOG_CATEGORY = 'static-analysis';

export class ToolInstaller {
  private static readonly defaultCommandRunner: CommandRunner = (command, args) => {
    return childProcess.spawnSync(command, args, {
      stdio: 'pipe',
      encoding: 'utf-8',
    });
  };

  private static commandRunner: CommandRunner = ToolInstaller.defaultCommandRunner;
  /**
   * Test helper to clear process-level cache between tests.
   */
  static resetForTests(): void {
    ToolInstallerCache.reset();
    ToolInstaller.commandRunner = ToolInstaller.defaultCommandRunner;
  }

  /**
   * Test helper to replace command execution behavior.
   */
  static setCommandRunnerForTests(runner: CommandRunner | null): void {
    ToolInstaller.commandRunner = runner ?? ToolInstaller.defaultCommandRunner;
  }

  static findExecutable(toolName: string): string | null {
    return resolveExecutable(toolName, {
      runCommand: (command, args) => ToolInstaller.runCommand(command, args),
      isToolInstalled: (executablePath) => ToolInstaller.isToolInstalled(executablePath),
      getManagedExecutablePath: (name) => ToolPaths.getManagedExecutablePath(name),
    });
  }

  static isToolInstalled(executablePath: string): { installed: boolean; version?: string } {
    return checkToolInstalled(executablePath);
  }

  static installSemgrep(): InstallResult {
    return installSemgrepWorkflow({
      runCommand: (command, args) => ToolInstaller.runCommand(command, args),
      isToolInstalled: (executablePath) => ToolInstaller.isToolInstalled(executablePath),
      findExecutable: (toolName) => ToolInstaller.findExecutable(toolName),
    });
  }

  static installQlty(allowSystemDependenciesInstall = false): InstallResult {
    return installQltyWorkflow({
      runCommand: (command, args) => ToolInstaller.runCommand(command, args),
      isToolInstalled: (executablePath) => ToolInstaller.isToolInstalled(executablePath),
      findExecutable: (toolName) => ToolInstaller.findExecutable(toolName),
      allowSystemDependenciesInstall,
    });
  }

  static async ensureAvailable(
    autoInstall: boolean,
    autoInstallSystemDeps = false
  ): Promise<ToolAvailability> {
    return ToolInstallerCache.getOrCompute(autoInstall, autoInstallSystemDeps, () =>
      ToolInstaller.computeAvailability(autoInstall, autoInstallSystemDeps)
    );
  }

  private static computeAvailability(
    autoInstall: boolean,
    autoInstallSystemDeps: boolean
  ): ToolAvailability {
    return {
      semgrep: ToolInstaller.resolveTool('semgrep', autoInstall, autoInstallSystemDeps),
      qlty: ToolInstaller.resolveTool('qlty', autoInstall, autoInstallSystemDeps),
    };
  }

  private static resolveTool(
    toolName: 'semgrep' | 'qlty',
    autoInstall: boolean,
    autoInstallSystemDeps: boolean
  ): ToolStatus {
    const existing = ToolInstaller.findExecutable(toolName);
    if (existing) {
      LoggerService.info(`${toolName} detected at ${existing}; auto-install skipped.`, {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
      return {
        available: true,
        executable: existing,
        installedNow: false,
      };
    }

    if (!autoInstall) {
      LoggerService.warn(`${toolName} is missing and auto-install is disabled.`, {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
      return {
        available: false,
        executable: null,
        installedNow: false,
        error: `${toolName} is not available and auto-install is disabled.`,
      };
    }

    LoggerService.info(`${toolName} not found. Starting auto-install flow.`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });
    const installResult =
      toolName === 'semgrep'
        ? ToolInstaller.installSemgrep()
        : ToolInstaller.installQlty(autoInstallSystemDeps);

    if (installResult.success && installResult.executable) {
      LoggerService.info(
        `${toolName} auto-install succeeded at ${installResult.executable}.`,
        {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        }
      );
      return {
        available: true,
        executable: installResult.executable,
        installedNow: true,
      };
    }

    LoggerService.warn(
      `${toolName} auto-install failed: ${installResult.error || `Failed to install ${toolName}`}`,
      {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      }
    );
    return {
      available: false,
      executable: null,
      installedNow: false,
      error: installResult.error || `Failed to install ${toolName}`,
    };
  }

  private static runCommand(
    command: string,
    args: string[]
  ): childProcess.SpawnSyncReturns<string> {
    return ToolInstaller.commandRunner(command, args);
  }
}
