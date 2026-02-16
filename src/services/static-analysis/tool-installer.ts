import * as childProcess from 'child_process';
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

  static installQlty(): InstallResult {
    return installQltyWorkflow({
      runCommand: (command, args) => ToolInstaller.runCommand(command, args),
      isToolInstalled: (executablePath) => ToolInstaller.isToolInstalled(executablePath),
      findExecutable: (toolName) => ToolInstaller.findExecutable(toolName),
    });
  }

  static async ensureAvailable(autoInstall: boolean): Promise<ToolAvailability> {
    return ToolInstallerCache.getOrCompute(autoInstall, () =>
      ToolInstaller.computeAvailability(autoInstall)
    );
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

    const installResult =
      toolName === 'semgrep' ? ToolInstaller.installSemgrep() : ToolInstaller.installQlty();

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

  private static runCommand(
    command: string,
    args: string[]
  ): childProcess.SpawnSyncReturns<string> {
    return ToolInstaller.commandRunner(command, args);
  }
}
