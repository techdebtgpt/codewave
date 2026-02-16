import fs from 'fs';
import * as childProcess from 'child_process';

export type CommandRunner = (
  command: string,
  args: string[]
) => childProcess.SpawnSyncReturns<string>;

export interface ToolInstalledInfo {
  installed: boolean;
  version?: string;
}

export interface ToolDiscoveryDependencies {
  runCommand: CommandRunner;
  isToolInstalled: (executablePath: string) => ToolInstalledInfo;
  getManagedExecutablePath: (toolName: string) => string;
}

export function findExecutable(toolName: string, deps: ToolDiscoveryDependencies): string | null {
  const systemExecutable = findInSystemPath(toolName, deps.runCommand);
  if (systemExecutable && deps.isToolInstalled(systemExecutable).installed) {
    return systemExecutable;
  }

  const managedExecutable = deps.getManagedExecutablePath(toolName);
  if (fileExists(managedExecutable) && deps.isToolInstalled(managedExecutable).installed) {
    return managedExecutable;
  }

  return null;
}

export function isToolInstalled(executablePath: string): ToolInstalledInfo {
  const result = childProcess.spawnSync(executablePath, ['--version'], {
    stdio: 'pipe',
    encoding: 'utf-8',
  });

  if (result.error || result.status !== 0) {
    return { installed: false };
  }

  const version = extractVersion(result.stdout, result.stderr);
  return version ? { installed: true, version } : { installed: true };
}

function findInSystemPath(toolName: string, runCommand: CommandRunner): string | null {
  const lookupCommand = process.platform === 'win32' ? 'where' : 'which';
  const result = runCommand(lookupCommand, [toolName]);

  if (result.error || result.status !== 0) {
    return null;
  }

  const candidates = String(result.stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const candidate of candidates) {
    if (findExecutableAt(candidate)) {
      return candidate;
    }
  }

  return null;
}

function extractVersion(stdout?: string, stderr?: string): string | undefined {
  const combined = `${stdout || ''}\n${stderr || ''}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return combined || undefined;
}

function findExecutableAt(targetPath: string): string | null {
  return fileExists(targetPath) ? targetPath : null;
}

function fileExists(targetPath: string): boolean {
  try {
    return fs.existsSync(targetPath);
  } catch {
    return false;
  }
}
