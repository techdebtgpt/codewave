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
  allowSystemDependenciesInstall?: boolean;
}

interface InstallCommand {
  cmd: string;
  args: string[];
}

interface NamedInstallCommand extends InstallCommand {
  label: string;
}

interface PrerequisiteInstallResult {
  success: boolean;
  error?: string;
}

const UNIX_COMMAND_PATH_FALLBACKS: Record<string, string[]> = {
  brew: ['/opt/homebrew/bin/brew', '/usr/local/bin/brew', '/home/linuxbrew/.linuxbrew/bin/brew'],
  'apt-get': ['/usr/bin/apt-get', '/bin/apt-get'],
  dnf: ['/usr/bin/dnf', '/bin/dnf'],
  yum: ['/usr/bin/yum', '/bin/yum'],
  microdnf: ['/usr/bin/microdnf', '/bin/microdnf'],
  pacman: ['/usr/bin/pacman', '/bin/pacman'],
  zypper: ['/usr/bin/zypper', '/bin/zypper'],
  apk: ['/sbin/apk', '/usr/sbin/apk'],
  pkg: ['/usr/sbin/pkg', '/sbin/pkg'],
  port: ['/opt/local/bin/port'],
  nix: ['/usr/bin/nix', '/bin/nix', '/nix/var/nix/profiles/default/bin/nix'],
  sudo: ['/usr/bin/sudo', '/bin/sudo'],
};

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

  if (process.platform === 'win32') {
    return installQltyOnWindows(deps);
  }

  const installCommand = getQltyInstallCommand(deps);
  let installResult = deps.runCommand(installCommand.cmd, installCommand.args);
  let installError = formatCommandError(installCommand.cmd, installCommand.args, installResult);
  if (installResult.status !== 0 || installResult.error) {
    LoggerService.warn(`Qlty installer script failed on first attempt: ${installError}`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });
  }

  if ((installResult.status !== 0 || installResult.error) && isMissingXzError(installResult)) {
    if (canAutoInstallSystemDeps(deps)) {
      LoggerService.warn(
        'Qlty installer reported missing xz dependency. Attempting automatic xz installation.',
        { category: STATIC_ANALYSIS_LOG_CATEGORY }
      );
      const prerequisiteInstall = installXzPrerequisite(deps);
      if (prerequisiteInstall.success) {
        installResult = deps.runCommand(installCommand.cmd, installCommand.args);
        installError = formatCommandError(installCommand.cmd, installCommand.args, installResult);
        if (installResult.status !== 0 || installResult.error) {
          LoggerService.warn(`Qlty installer still failed after xz install: ${installError}`, {
            category: STATIC_ANALYSIS_LOG_CATEGORY,
          });
        }
      } else {
        installError = [installError, prerequisiteInstall.error].filter(Boolean).join(' | ');
        LoggerService.warn(
          `Automatic xz installation failed before qlty retry: ${prerequisiteInstall.error}`,
          {
            category: STATIC_ANALYSIS_LOG_CATEGORY,
          }
        );
      }
    } else {
      const manualInstallMessage = buildManualXzInstallMessage();
      installError = [installError, manualInstallMessage].filter(Boolean).join(' | ');
      LoggerService.warn(
        `Qlty installer requires xz but staticAnalysis.autoInstallSystemDeps is disabled. ${manualInstallMessage}`,
        {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        }
      );
    }
  }

  if (installResult.status !== 0 || installResult.error) {
    LoggerService.warn('Attempting qlty installation fallback via Homebrew.', {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });
    const fallbackResult = installQltyWithHomebrew(deps);
    if (fallbackResult.success && fallbackResult.executable) {
      const resolved = finalizeInstalledQlty(deps, fallbackResult.executable);
      if (resolved.success) {
        return resolved;
      }
      installError = [installError, resolved.error].filter(Boolean).join(' | ');
    } else if (fallbackResult.error) {
      installError = [installError, fallbackResult.error].filter(Boolean).join(' | ');
      LoggerService.warn(`Qlty Homebrew fallback failed: ${fallbackResult.error}`, {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
    }

    return { success: false, executable: null, error: installError };
  }

  const discoveredExecutable = locateQltyExecutable(deps);
  if (!discoveredExecutable) {
    LoggerService.warn(
      'Qlty install finished but executable was not discovered in PATH or known install locations.',
      { category: STATIC_ANALYSIS_LOG_CATEGORY }
    );
    return {
      success: false,
      executable: null,
      error:
        'Qlty installer completed, but executable was not found in PATH or known install locations.',
    };
  }

  return finalizeInstalledQlty(deps, discoveredExecutable);
}

function installQltyOnWindows(deps: ToolInstallationDependencies): InstallResult {
  const attempts = getWindowsQltyInstallCommands(deps);
  const attemptErrors: string[] = [];

  for (const attempt of attempts) {
    LoggerService.info(`Attempting qlty install via ${attempt.label}.`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });

    const outcome = runQltyInstallAttempt(deps, attempt);
    if (outcome.success && outcome.executable) {
      return finalizeInstalledQlty(deps, outcome.executable);
    }

    if (outcome.error) {
      attemptErrors.push(`${attempt.label}: ${outcome.error}`);
    }
  }

  return {
    success: false,
    executable: null,
    error: attemptErrors.length
      ? attemptErrors.join(' | ')
      : 'Failed to install qlty on Windows.',
  };
}

function runQltyInstallAttempt(
  deps: ToolInstallationDependencies,
  attempt: NamedInstallCommand
): InstallResult {
  let installResult = deps.runCommand(attempt.cmd, attempt.args);
  let installError = formatCommandError(attempt.cmd, attempt.args, installResult);

  if (installResult.status !== 0 || installResult.error) {
    LoggerService.warn(`Qlty install attempt (${attempt.label}) failed: ${installError}`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });
  }

  if ((installResult.status !== 0 || installResult.error) && isMissingXzError(installResult)) {
    if (canAutoInstallSystemDeps(deps)) {
      LoggerService.warn(
        `Qlty install attempt (${attempt.label}) requires xz. Attempting automatic xz installation.`,
        { category: STATIC_ANALYSIS_LOG_CATEGORY }
      );
      const prerequisiteInstall = installXzPrerequisite(deps);
      if (prerequisiteInstall.success) {
        installResult = deps.runCommand(attempt.cmd, attempt.args);
        installError = formatCommandError(attempt.cmd, attempt.args, installResult);
        if (installResult.status !== 0 || installResult.error) {
          LoggerService.warn(
            `Qlty install attempt (${attempt.label}) still failed after xz install: ${installError}`,
            { category: STATIC_ANALYSIS_LOG_CATEGORY }
          );
        }
      } else {
        installError = [installError, prerequisiteInstall.error].filter(Boolean).join(' | ');
        LoggerService.warn(
          `Automatic xz installation failed before qlty attempt (${attempt.label}) retry: ${prerequisiteInstall.error}`,
          { category: STATIC_ANALYSIS_LOG_CATEGORY }
        );
      }
    } else {
      const manualInstallMessage = buildManualXzInstallMessage();
      installError = [installError, manualInstallMessage].filter(Boolean).join(' | ');
      LoggerService.warn(
        `Qlty install attempt (${attempt.label}) requires xz but staticAnalysis.autoInstallSystemDeps is disabled. ${manualInstallMessage}`,
        { category: STATIC_ANALYSIS_LOG_CATEGORY }
      );
    }
  }

  if (installResult.status !== 0 || installResult.error) {
    return { success: false, executable: null, error: installError };
  }

  const discoveredExecutable = locateQltyExecutable(deps);
  if (!discoveredExecutable) {
    return {
      success: false,
      executable: null,
      error:
        'qlty install command succeeded, but executable was not found in PATH or known install locations.',
    };
  }

  return { success: true, executable: discoveredExecutable };
}

function getWindowsQltyInstallCommands(
  deps: ToolInstallationDependencies
): NamedInstallCommand[] {
  const attempts: NamedInstallCommand[] = [];
  const winget = resolveCommandPath('winget', deps);
  const choco = resolveCommandPath('choco', deps);
  const scoop = resolveCommandPath('scoop', deps);

  if (winget) {
    attempts.push({
      label: 'winget-id',
      cmd: winget,
      args: [
        'install',
        '--id',
        'Qlty.qlty',
        '--exact',
        '--silent',
        '--accept-package-agreements',
        '--accept-source-agreements',
      ],
    });
    attempts.push({
      label: 'winget',
      cmd: winget,
      args: [
        'install',
        'qlty',
        '--silent',
        '--accept-package-agreements',
        '--accept-source-agreements',
      ],
    });
  }

  if (choco) {
    attempts.push({
      label: 'choco',
      cmd: choco,
      args: ['install', 'qlty', '-y'],
    });
  }

  if (scoop) {
    attempts.push({
      label: 'scoop',
      cmd: scoop,
      args: ['install', 'qlty'],
    });
  }

  attempts.push({
    label: 'powershell-script',
    ...getQltyInstallCommand(deps),
  });

  return attempts;
}

function getQltyInstallCommand(deps: ToolInstallationDependencies): InstallCommand {
  if (process.platform === 'win32') {
    return {
      cmd: resolveCommandPath('powershell', deps) || 'powershell',
      args: [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        'iwr -useb https://qlty.sh | iex',
      ],
    };
  }

  return {
    cmd: resolveCommandPath('sh', deps) || 'sh',
    args: ['-c', 'curl -fsSL https://qlty.sh | sh'],
  };
}

function finalizeInstalledQlty(
  deps: ToolInstallationDependencies,
  discoveredExecutable: string
): InstallResult {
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

function installXzPrerequisite(
  deps: ToolInstallationDependencies
): PrerequisiteInstallResult {
  const candidateCommands = getXzInstallCommands(deps);
  if (candidateCommands.length === 0) {
    return {
      success: false,
      error:
        `qlty install requires xz, and no supported package manager (winget, choco, scoop, brew, apt-get, dnf, yum, microdnf, pacman, zypper, apk, pkg, port, nix) was found in PATH or common locations. ${buildManualXzInstallMessage()}`,
    };
  }

  const attemptErrors: string[] = [];
  for (const command of candidateCommands) {
    LoggerService.info(
      `Attempting to install xz prerequisite via: ${command.cmd} ${command.args.join(' ')}`,
      {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      }
    );
    const result = deps.runCommand(command.cmd, command.args);
    if (result.status === 0 && !result.error) {
      LoggerService.info('Installed xz prerequisite for qlty.', {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
      return { success: true };
    }
    const commandError = formatCommandError(command.cmd, command.args, result);
    attemptErrors.push(commandError);
    LoggerService.warn(`Failed xz install attempt: ${commandError}`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });
  }

  return {
    success: false,
    error: `qlty install requires xz and automatic install failed: ${attemptErrors.join(' | ')} | ${buildManualXzInstallMessage()}`,
  };
}

function getXzInstallCommands(deps: ToolInstallationDependencies): InstallCommand[] {
  const commands: InstallCommand[] = [];
  const winget = resolveCommandPath('winget', deps);
  const choco = resolveCommandPath('choco', deps);
  const scoop = resolveCommandPath('scoop', deps);
  const brew = resolveCommandPath('brew', deps);
  const aptGet = resolveCommandPath('apt-get', deps);
  const dnf = resolveCommandPath('dnf', deps);
  const yum = resolveCommandPath('yum', deps);
  const microdnf = resolveCommandPath('microdnf', deps);
  const pacman = resolveCommandPath('pacman', deps);
  const zypper = resolveCommandPath('zypper', deps);
  const apk = resolveCommandPath('apk', deps);
  const pkg = resolveCommandPath('pkg', deps);
  const port = resolveCommandPath('port', deps);
  const nix = resolveCommandPath('nix', deps);
  const sudo = resolveCommandPath('sudo', deps);

  if (winget) {
    commands.push({
      cmd: winget,
      args: [
        'install',
        '--id',
        'TukaaniProject.XZ',
        '--exact',
        '--silent',
        '--accept-package-agreements',
        '--accept-source-agreements',
      ],
    });
    commands.push({
      cmd: winget,
      args: [
        'install',
        'xz',
        '--silent',
        '--accept-package-agreements',
        '--accept-source-agreements',
      ],
    });
  }
  if (choco) {
    commands.push({ cmd: choco, args: ['install', 'xz', '-y'] });
  }
  if (scoop) {
    commands.push({ cmd: scoop, args: ['install', 'xz'] });
  }
  if (brew) {
    commands.push({ cmd: brew, args: ['install', 'xz'] });
  }
  if (aptGet) {
    commands.push({ cmd: aptGet, args: ['install', '-y', 'xz-utils'] });
    if (sudo) {
      commands.push({ cmd: sudo, args: ['-n', aptGet, 'install', '-y', 'xz-utils'] });
    }
  }
  if (dnf) {
    commands.push({ cmd: dnf, args: ['install', '-y', 'xz'] });
    if (sudo) {
      commands.push({ cmd: sudo, args: ['-n', dnf, 'install', '-y', 'xz'] });
    }
  }
  if (yum) {
    commands.push({ cmd: yum, args: ['install', '-y', 'xz'] });
    if (sudo) {
      commands.push({ cmd: sudo, args: ['-n', yum, 'install', '-y', 'xz'] });
    }
  }
  if (microdnf) {
    commands.push({ cmd: microdnf, args: ['install', '-y', 'xz'] });
    if (sudo) {
      commands.push({ cmd: sudo, args: ['-n', microdnf, 'install', '-y', 'xz'] });
    }
  }
  if (pacman) {
    commands.push({ cmd: pacman, args: ['-S', '--noconfirm', 'xz'] });
    if (sudo) {
      commands.push({ cmd: sudo, args: ['-n', pacman, '-S', '--noconfirm', 'xz'] });
    }
  }
  if (zypper) {
    commands.push({ cmd: zypper, args: ['--non-interactive', 'install', 'xz'] });
    if (sudo) {
      commands.push({
        cmd: sudo,
        args: ['-n', zypper, '--non-interactive', 'install', 'xz'],
      });
    }
  }
  if (apk) {
    commands.push({ cmd: apk, args: ['add', 'xz'] });
    if (sudo) {
      commands.push({ cmd: sudo, args: ['-n', apk, 'add', 'xz'] });
    }
  }
  if (pkg) {
    commands.push({ cmd: pkg, args: ['install', '-y', 'xz'] });
    if (sudo) {
      commands.push({ cmd: sudo, args: ['-n', pkg, 'install', '-y', 'xz'] });
    }
  }
  if (port) {
    commands.push({ cmd: port, args: ['install', 'xz'] });
    if (sudo) {
      commands.push({ cmd: sudo, args: ['-n', port, 'install', 'xz'] });
    }
  }
  if (nix) {
    commands.push({ cmd: nix, args: ['profile', 'install', 'nixpkgs#xz'] });
  }

  return commands;
}

function installQltyWithHomebrew(deps: ToolInstallationDependencies): InstallResult {
  const brew = resolveCommandPath('brew', deps);
  if (!brew) {
    return {
      success: false,
      executable: null,
      error: 'qlty fallback install skipped: brew not found in PATH or common locations.',
    };
  }

  LoggerService.info(`Running qlty fallback install with Homebrew at ${brew}`, {
    category: STATIC_ANALYSIS_LOG_CATEGORY,
  });
  const installResult = deps.runCommand(brew, ['install', 'qlty']);
  if (installResult.status !== 0 || installResult.error) {
    return {
      success: false,
      executable: null,
      error: formatCommandError(brew, ['install', 'qlty'], installResult),
    };
  }

  const discoveredExecutable = locateQltyExecutable(deps);
  if (!discoveredExecutable) {
    return {
      success: false,
      executable: null,
      error: 'brew installed qlty, but executable was not found in PATH or known install locations.',
    };
  }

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

function isMissingXzError(result: childProcess.SpawnSyncReturns<string>): boolean {
  const combined = `${result.stderr || ''}\n${result.stdout || ''}`.toLowerCase();
  return (
    (combined.includes('xz') && combined.includes('required')) ||
    combined.includes('install qlty') && combined.includes('xz')
  );
}

function locateQltyExecutable(deps: ToolInstallationDependencies): string | null {
  const fromPath = deps.findExecutable('qlty');
  if (fromPath) {
    return fromPath;
  }

  const candidates =
    process.platform === 'win32'
      ? getWindowsQltyExecutableCandidates()
      : [
          path.join(os.homedir(), '.qlty', 'bin', ToolPaths.binaryName('qlty')),
          path.join(os.homedir(), '.local', 'bin', ToolPaths.binaryName('qlty')),
        ];

  for (const candidate of candidates) {
    const executable = findExecutableAt(candidate);
    if (executable) {
      appendDirectoryToProcessPath(path.dirname(executable));
      return executable;
    }
  }

  return null;
}

function resolveCommandPath(
  commandName: string,
  deps: ToolInstallationDependencies
): string | null {
  const discovered = deps.findExecutable(commandName);
  if (discovered) {
    return discovered;
  }

  const fallbacks = getCommandPathFallbacks(commandName);
  if (!fallbacks) {
    return null;
  }

  for (const candidate of fallbacks) {
    if (findExecutableAt(candidate)) {
      return candidate;
    }
  }

  return null;
}

function getCommandPathFallbacks(commandName: string): string[] | null {
  if (process.platform !== 'win32') {
    return UNIX_COMMAND_PATH_FALLBACKS[commandName] || null;
  }

  const userProfile = process.env.USERPROFILE || os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(userProfile, 'AppData', 'Local');
  const programData = process.env.ProgramData || 'C:\\ProgramData';
  const windowsFallbacks: Record<string, string[]> = {
    winget: [
      path.join(localAppData, 'Microsoft', 'WindowsApps', 'winget.exe'),
      'C:\\Windows\\System32\\winget.exe',
    ],
    choco: [path.join(programData, 'chocolatey', 'bin', 'choco.exe')],
    scoop: [
      path.join(userProfile, 'scoop', 'shims', 'scoop.cmd'),
      path.join(userProfile, 'scoop', 'shims', 'scoop.exe'),
    ],
    powershell: [
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
    ],
    sh: ['C:\\Program Files\\Git\\bin\\sh.exe'],
    sudo: [],
  };

  return windowsFallbacks[commandName] || null;
}

function getWindowsQltyExecutableCandidates(): string[] {
  const userProfile = process.env.USERPROFILE || os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(userProfile, 'AppData', 'Local');
  const programData = process.env.ProgramData || 'C:\\ProgramData';

  return [
    path.join(userProfile, '.qlty', 'bin', 'qlty.exe'),
    path.join(userProfile, '.local', 'bin', 'qlty.exe'),
    path.join(userProfile, 'scoop', 'shims', 'qlty.exe'),
    path.join(userProfile, 'scoop', 'apps', 'qlty', 'current', 'qlty.exe'),
    path.join(programData, 'chocolatey', 'bin', 'qlty.exe'),
    path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'qlty.exe'),
    path.join(localAppData, 'Programs', 'qlty', 'qlty.exe'),
    path.join(localAppData, 'qlty', 'bin', 'qlty.exe'),
  ];
}

function appendDirectoryToProcessPath(directoryPath: string): void {
  if (!directoryPath) {
    return;
  }

  const currentPath = process.env.PATH || '';
  const delimiter = path.delimiter;
  const segments = currentPath
    .split(delimiter)
    .map((segment) => segment.trim())
    .filter(Boolean);

  const alreadyPresent = segments.some((segment) =>
    process.platform === 'win32'
      ? segment.toLowerCase() === directoryPath.toLowerCase()
      : segment === directoryPath
  );

  if (alreadyPresent) {
    return;
  }

  process.env.PATH = currentPath ? `${directoryPath}${delimiter}${currentPath}` : directoryPath;
  LoggerService.info(`Added ${directoryPath} to PATH for current process.`, {
    category: STATIC_ANALYSIS_LOG_CATEGORY,
  });
}

function canAutoInstallSystemDeps(deps: ToolInstallationDependencies): boolean {
  return deps.allowSystemDependenciesInstall === true;
}

function buildManualXzInstallMessage(): string {
  return (
    'Install xz manually and retry (macOS: brew install xz; Ubuntu/Debian: sudo apt-get install -y xz-utils; ' +
    'Fedora/RHEL: sudo dnf install -y xz; Alpine: sudo apk add xz; Arch: sudo pacman -S --noconfirm xz; ' +
    'Windows: winget install TukaaniProject.XZ) or set staticAnalysis.autoInstallSystemDeps=true.'
  );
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
