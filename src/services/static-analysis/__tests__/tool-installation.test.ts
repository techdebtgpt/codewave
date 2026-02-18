import fs from 'fs';
import os from 'os';
import path from 'path';
import { SpawnSyncReturns } from 'child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolPaths } from '../tool-paths';
import { installQlty, ToolInstallationDependencies } from '../tool-installation';

function createSpawnResult(
  overrides: Partial<SpawnSyncReturns<string>>
): SpawnSyncReturns<string> {
  return {
    status: 0,
    stdout: '',
    stderr: '',
    output: ['', '', ''],
    pid: 1234,
    signal: null,
    ...overrides,
  } as SpawnSyncReturns<string>;
}

function isQltyInstallScript(command: string, args: string[]): boolean {
  if (process.platform === 'win32') {
    return (
      (command.toLowerCase().includes('powershell') || command.toLowerCase().endsWith('pwsh.exe')) &&
      args.some((arg) => arg.includes('https://qlty.sh'))
    );
  }
  return command === 'sh' && args.length >= 2 && args[1] === 'curl -fsSL https://qlty.sh | sh';
}

function withMockedPlatform(platform: NodeJS.Platform, fn: () => void): void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  try {
    fn();
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(process, 'platform', originalDescriptor);
    }
  }
}

describe('tool-installation installQlty', () => {
  let tempRoot: string;
  let qltyExecutable: string;
  let brewExecutable: string;
  const originalHome = process.env.HOME;
  const originalUserProfile = process.env.USERPROFILE;
  const originalLocalAppData = process.env.LOCALAPPDATA;
  const originalProgramData = process.env.ProgramData;
  const originalPath = process.env.PATH;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-installation-'));
    process.env.CODEWAVE_TOOLS_DIR = tempRoot;
    process.env.HOME = tempRoot;
    process.env.USERPROFILE = tempRoot;
    process.env.LOCALAPPDATA = path.join(tempRoot, 'AppData', 'Local');
    process.env.ProgramData = path.join(tempRoot, 'ProgramData');
    process.env.PATH = '/usr/bin:/bin';

    qltyExecutable = path.join(tempRoot, ToolPaths.binaryName('qlty'));
    brewExecutable = path.join(tempRoot, ToolPaths.binaryName('brew'));
    fs.writeFileSync(qltyExecutable, '#!/bin/sh\necho qlty\n');
    fs.chmodSync(qltyExecutable, 0o755);
    fs.writeFileSync(brewExecutable, '#!/bin/sh\necho brew\n');
    fs.chmodSync(brewExecutable, 0o755);
  });

  afterEach(() => {
    delete process.env.CODEWAVE_TOOLS_DIR;
    if (originalHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = originalHome;
    }
    if (originalUserProfile === undefined) {
      delete process.env.USERPROFILE;
    } else {
      process.env.USERPROFILE = originalUserProfile;
    }
    if (originalLocalAppData === undefined) {
      delete process.env.LOCALAPPDATA;
    } else {
      process.env.LOCALAPPDATA = originalLocalAppData;
    }
    if (originalProgramData === undefined) {
      delete process.env.ProgramData;
    } else {
      process.env.ProgramData = originalProgramData;
    }
    if (originalPath === undefined) {
      delete process.env.PATH;
    } else {
      process.env.PATH = originalPath;
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('auto-installs xz and retries qlty installer when xz is missing', () => {
    let installerCalls = 0;
    const runCommand = vi.fn((command: string, args: string[]) => {
      if (isQltyInstallScript(command, args)) {
        installerCalls += 1;
        if (installerCalls === 1) {
          return createSpawnResult({
            status: 1,
            stderr: 'error: xz is required to install qlty',
          });
        }
        return createSpawnResult({ status: 0 });
      }

      if (command === brewExecutable && args.join(' ') === 'install xz') {
        return createSpawnResult({ status: 0 });
      }

      return createSpawnResult({ status: 1, stderr: 'unexpected command' });
    });

    const deps: ToolInstallationDependencies = {
      runCommand,
      isToolInstalled: (executablePath) => ({ installed: fs.existsSync(executablePath) }),
      findExecutable: (toolName) => {
        if (toolName === 'brew') {
          return brewExecutable;
        }
        if (toolName === 'qlty') {
          return qltyExecutable;
        }
        return null;
      },
      allowSystemDependenciesInstall: true,
    };

    const result = installQlty(deps);

    expect(result.success).toBe(true);
    expect(result.executable).toBe(ToolPaths.getManagedExecutablePath('qlty'));
    expect(installerCalls).toBe(2);
    expect(runCommand).toHaveBeenCalledWith(brewExecutable, ['install', 'xz']);
  });

  it('returns a clear error when xz is missing and no package manager is available', () => {
    const fallbackPackageManagerPaths = new Set([
      '/opt/homebrew/bin/brew',
      '/usr/local/bin/brew',
      '/home/linuxbrew/.linuxbrew/bin/brew',
      '/usr/bin/apt-get',
      '/bin/apt-get',
      '/usr/bin/dnf',
      '/bin/dnf',
      '/usr/bin/yum',
      '/bin/yum',
      '/usr/bin/microdnf',
      '/bin/microdnf',
      '/usr/bin/pacman',
      '/bin/pacman',
      '/usr/bin/zypper',
      '/bin/zypper',
      '/sbin/apk',
      '/usr/sbin/apk',
      '/usr/sbin/pkg',
      '/sbin/pkg',
      '/opt/local/bin/port',
      '/usr/bin/nix',
      '/bin/nix',
      '/nix/var/nix/profiles/default/bin/nix',
      '/usr/bin/sudo',
      '/bin/sudo',
    ]);
    const originalExistsSync = fs.existsSync.bind(fs);
    vi.spyOn(fs, 'existsSync').mockImplementation((targetPath) => {
      const normalized = String(targetPath);
      if (fallbackPackageManagerPaths.has(normalized)) {
        return false;
      }
      return originalExistsSync(targetPath);
    });

    const runCommand = vi.fn((command: string, args: string[]) => {
      if (isQltyInstallScript(command, args)) {
        return createSpawnResult({
          status: 1,
          stderr: 'error: xz is required to install qlty',
        });
      }
      return createSpawnResult({ status: 1, stderr: 'not found' });
    });

    const deps: ToolInstallationDependencies = {
      runCommand,
      isToolInstalled: () => ({ installed: false }),
      findExecutable: () => null,
      allowSystemDependenciesInstall: true,
    };

    const result = installQlty(deps);

    expect(result.success).toBe(false);
    expect(result.error).toContain('qlty install requires xz');
    expect(result.error).toContain('no supported package manager');
    expect(result.error).toContain('PATH or common locations');
  });

  it('provides manual install instructions when system-deps auto-install is disabled', () => {
    const runCommand = vi.fn((command: string, args: string[]) => {
      if (isQltyInstallScript(command, args)) {
        return createSpawnResult({
          status: 1,
          stderr: 'error: xz is required to install qlty',
        });
      }
      return createSpawnResult({ status: 1, stderr: 'unexpected command' });
    });

    const deps: ToolInstallationDependencies = {
      runCommand,
      isToolInstalled: () => ({ installed: false }),
      findExecutable: () => null,
      allowSystemDependenciesInstall: false,
    };

    const result = installQlty(deps);

    expect(result.success).toBe(false);
    expect(result.error).toContain('staticAnalysis.autoInstallSystemDeps=true');
    expect(result.error).toContain('Install xz manually and retry');
    expect(
      runCommand.mock.calls.some(([, args]) => Array.isArray(args) && args.join(' ').includes('install xz'))
    ).toBe(false);
  });

  it('uses brew from common fallback locations when brew is not discoverable in PATH', () => {
    const commonBrewPath = '/opt/homebrew/bin/brew';
    let installerCalls = 0;
    const originalExistsSync = fs.existsSync.bind(fs);

    vi.spyOn(fs, 'existsSync').mockImplementation((targetPath) => {
      if (String(targetPath) === commonBrewPath) {
        return true;
      }
      return originalExistsSync(targetPath);
    });

    const runCommand = vi.fn((command: string, args: string[]) => {
      if (isQltyInstallScript(command, args)) {
        installerCalls += 1;
        if (installerCalls === 1) {
          return createSpawnResult({
            status: 1,
            stderr: 'error: xz is required to install qlty',
          });
        }
        return createSpawnResult({ status: 0 });
      }

      if (command === commonBrewPath && args.join(' ') === 'install xz') {
        return createSpawnResult({ status: 0 });
      }

      return createSpawnResult({ status: 1, stderr: 'unexpected command' });
    });

    const deps: ToolInstallationDependencies = {
      runCommand,
      isToolInstalled: (executablePath) => ({ installed: fs.existsSync(executablePath) }),
      findExecutable: (toolName) => {
        if (toolName === 'qlty') {
          return qltyExecutable;
        }
        return null;
      },
      allowSystemDependenciesInstall: true,
    };

    const result = installQlty(deps);

    expect(result.success).toBe(true);
    expect(result.executable).toBe(ToolPaths.getManagedExecutablePath('qlty'));
    expect(runCommand).toHaveBeenCalledWith(commonBrewPath, ['install', 'xz']);
    expect(installerCalls).toBe(2);
  });

  it('uses macports from common fallback locations when brew is unavailable', () => {
    const commonPortPath = '/opt/local/bin/port';
    let installerCalls = 0;
    const originalExistsSync = fs.existsSync.bind(fs);

    vi.spyOn(fs, 'existsSync').mockImplementation((targetPath) => {
      if (String(targetPath) === commonPortPath) {
        return true;
      }
      return originalExistsSync(targetPath);
    });

    const runCommand = vi.fn((command: string, args: string[]) => {
      if (isQltyInstallScript(command, args)) {
        installerCalls += 1;
        if (installerCalls === 1) {
          return createSpawnResult({
            status: 1,
            stderr: 'error: xz is required to install qlty',
          });
        }
        return createSpawnResult({ status: 0 });
      }

      if (command === commonPortPath && args.join(' ') === 'install xz') {
        return createSpawnResult({ status: 0 });
      }

      return createSpawnResult({ status: 1, stderr: 'unexpected command' });
    });

    const deps: ToolInstallationDependencies = {
      runCommand,
      isToolInstalled: (executablePath) => ({ installed: fs.existsSync(executablePath) }),
      findExecutable: (toolName) => {
        if (toolName === 'qlty') {
          return qltyExecutable;
        }
        return null;
      },
      allowSystemDependenciesInstall: true,
    };

    const result = installQlty(deps);

    expect(result.success).toBe(true);
    expect(result.executable).toBe(ToolPaths.getManagedExecutablePath('qlty'));
    expect(runCommand).toHaveBeenCalledWith(commonPortPath, ['install', 'xz']);
    expect(installerCalls).toBe(2);
  });

  it('falls back to brew install qlty when script install fails for other reasons', () => {
    const runCommand = vi.fn((command: string, args: string[]) => {
      if (isQltyInstallScript(command, args)) {
        return createSpawnResult({ status: 1, stderr: 'temporary network failure' });
      }
      if (command === brewExecutable && args.join(' ') === 'install qlty') {
        return createSpawnResult({ status: 0 });
      }
      return createSpawnResult({ status: 1, stderr: 'unexpected command' });
    });

    const deps: ToolInstallationDependencies = {
      runCommand,
      isToolInstalled: (executablePath) => ({ installed: fs.existsSync(executablePath) }),
      findExecutable: (toolName) => {
        if (toolName === 'brew') {
          return brewExecutable;
        }
        if (toolName === 'qlty') {
          return qltyExecutable;
        }
        return null;
      },
      allowSystemDependenciesInstall: true,
    };

    const result = installQlty(deps);

    expect(result.success).toBe(true);
    expect(runCommand).toHaveBeenCalledWith(brewExecutable, ['install', 'qlty']);
    expect(runCommand).not.toHaveBeenCalledWith(brewExecutable, ['install', 'xz']);
  });

  it('uses winget on Windows before PowerShell fallback and resolves qlty from WinGet links', () => {
    withMockedPlatform('win32', () => {
      const wingetPath = 'C:\\Windows\\System32\\winget.exe';
      const qltyWinPath = path.join(
        process.env.LOCALAPPDATA || '',
        'Microsoft',
        'WinGet',
        'Links',
        'qlty.exe'
      );
      fs.mkdirSync(path.dirname(qltyWinPath), { recursive: true });
      fs.writeFileSync(qltyWinPath, 'qlty');

      const originalExistsSync = fs.existsSync.bind(fs);
      vi.spyOn(fs, 'existsSync').mockImplementation((targetPath) => {
        if (String(targetPath) === wingetPath) {
          return true;
        }
        return originalExistsSync(targetPath);
      });

      const runCommand = vi.fn((command: string, args: string[]) => {
        if (
          command === wingetPath &&
          args[0] === 'install' &&
          args.includes('--id') &&
          args.includes('Qlty.qlty')
        ) {
          return createSpawnResult({ status: 0 });
        }
        return createSpawnResult({ status: 1, stderr: 'unexpected command' });
      });

      const deps: ToolInstallationDependencies = {
        runCommand,
        isToolInstalled: (executablePath) => ({ installed: fs.existsSync(executablePath) }),
        findExecutable: (toolName) => {
          if (toolName === 'qlty') {
            return null;
          }
          return null;
        },
        allowSystemDependenciesInstall: true,
      };

      const result = installQlty(deps);

      expect(result.success).toBe(true);
      expect(runCommand).toHaveBeenCalledWith(
        wingetPath,
        expect.arrayContaining(['install', '--id', 'Qlty.qlty'])
      );
      expect(process.env.PATH).toContain(path.dirname(qltyWinPath));
    });
  });

  it('on Windows installs xz via Chocolatey and retries PowerShell qlty install', () => {
    withMockedPlatform('win32', () => {
      const chocoPath = path.join(process.env.ProgramData || '', 'chocolatey', 'bin', 'choco.exe');
      const powershellPath = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
      const qltyWinPath = path.join(process.env.USERPROFILE || '', '.qlty', 'bin', 'qlty.exe');
      fs.mkdirSync(path.dirname(qltyWinPath), { recursive: true });
      fs.writeFileSync(qltyWinPath, 'qlty');

      let scriptCalls = 0;
      const originalExistsSync = fs.existsSync.bind(fs);
      vi.spyOn(fs, 'existsSync').mockImplementation((targetPath) => {
        const normalized = String(targetPath);
        if (normalized === chocoPath || normalized === powershellPath) {
          return true;
        }
        if (normalized.endsWith(path.join('Microsoft', 'WindowsApps', 'winget.exe'))) {
          return false;
        }
        return originalExistsSync(targetPath);
      });

      const runCommand = vi.fn((command: string, args: string[]) => {
        if (command === chocoPath && args.join(' ') === 'install qlty -y') {
          return createSpawnResult({ status: 1, stderr: 'package not found' });
        }
        if (command === chocoPath && args.join(' ') === 'install xz -y') {
          return createSpawnResult({ status: 0 });
        }
        if (isQltyInstallScript(command, args)) {
          scriptCalls += 1;
          if (scriptCalls === 1) {
            return createSpawnResult({
              status: 1,
              stderr: 'error: xz is required to install qlty',
            });
          }
          return createSpawnResult({ status: 0 });
        }
        return createSpawnResult({ status: 1, stderr: 'unexpected command' });
      });

      const deps: ToolInstallationDependencies = {
        runCommand,
        isToolInstalled: (executablePath) => ({ installed: fs.existsSync(executablePath) }),
        findExecutable: () => null,
        allowSystemDependenciesInstall: true,
      };

      const result = installQlty(deps);

      expect(result.success).toBe(true);
      expect(runCommand).toHaveBeenCalledWith(chocoPath, ['install', 'xz', '-y']);
      expect(scriptCalls).toBe(2);
    });
  });
});
