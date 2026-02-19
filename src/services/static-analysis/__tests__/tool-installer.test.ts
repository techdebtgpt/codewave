import fs from 'fs';
import os from 'os';
import path from 'path';
import { SpawnSyncReturns } from 'child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoggerService } from '../../../common/logger';
import { SilentTransport } from '../../../common/logger/transports/silent.transport';
import { ToolInstaller } from '../tool-installer';

function createSpawnResult(overrides: Partial<SpawnSyncReturns<string>>): SpawnSyncReturns<string> {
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

describe('ToolInstaller', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-installer-'));
    LoggerService.setTransport(new SilentTransport());
    ToolInstaller.resetForTests();
    process.env.CODEWAVE_TOOLS_DIR = tempRoot;
  });

  afterEach(() => {
    delete process.env.CODEWAVE_TOOLS_DIR;
    ToolInstaller.resetForTests();
    LoggerService.resetForTests();
    vi.restoreAllMocks();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('returns available status when both tools are already found', async () => {
    const findSpy = vi
      .spyOn(ToolInstaller, 'findExecutable')
      .mockImplementation((tool) => `/usr/bin/${tool}`);
    const semgrepInstallSpy = vi.spyOn(ToolInstaller, 'installSemgrep');
    const qltyInstallSpy = vi.spyOn(ToolInstaller, 'installQlty');

    const result = await ToolInstaller.ensureAvailable(false);

    expect(result.semgrep.available).toBe(true);
    expect(result.semgrep.executable).toBe('/usr/bin/semgrep');
    expect(result.semgrep.installedNow).toBe(false);

    expect(result.qlty.available).toBe(true);
    expect(result.qlty.executable).toBe('/usr/bin/qlty');
    expect(result.qlty.installedNow).toBe(false);

    expect(findSpy).toHaveBeenCalledTimes(2);
    expect(semgrepInstallSpy).not.toHaveBeenCalled();
    expect(qltyInstallSpy).not.toHaveBeenCalled();
  });

  it('does not install missing tools when autoInstall is false', async () => {
    vi.spyOn(ToolInstaller, 'findExecutable').mockReturnValue(null);
    const semgrepInstallSpy = vi.spyOn(ToolInstaller, 'installSemgrep');
    const qltyInstallSpy = vi.spyOn(ToolInstaller, 'installQlty');

    const result = await ToolInstaller.ensureAvailable(false);

    expect(result.semgrep.available).toBe(false);
    expect(result.semgrep.installedNow).toBe(false);
    expect(result.semgrep.error).toContain('auto-install is disabled');

    expect(result.qlty.available).toBe(false);
    expect(result.qlty.installedNow).toBe(false);
    expect(result.qlty.error).toContain('auto-install is disabled');

    expect(semgrepInstallSpy).not.toHaveBeenCalled();
    expect(qltyInstallSpy).not.toHaveBeenCalled();
  });

  it('attempts install when tools are missing and autoInstall is true', async () => {
    vi.spyOn(ToolInstaller, 'findExecutable').mockReturnValue(null);
    vi.spyOn(ToolInstaller, 'installSemgrep').mockReturnValue({
      success: true,
      executable: '/managed/semgrep',
    });
    vi.spyOn(ToolInstaller, 'installQlty').mockReturnValue({
      success: false,
      executable: null,
      error: 'qlty install failed',
    });

    const result = await ToolInstaller.ensureAvailable(true);

    expect(result.semgrep.available).toBe(true);
    expect(result.semgrep.executable).toBe('/managed/semgrep');
    expect(result.semgrep.installedNow).toBe(true);

    expect(result.qlty.available).toBe(false);
    expect(result.qlty.executable).toBeNull();
    expect(result.qlty.installedNow).toBe(false);
    expect(result.qlty.error).toContain('qlty install failed');
  });

  it('uses cache so repeated ensureAvailable calls with same mode do not re-check tools', async () => {
    const findSpy = vi
      .spyOn(ToolInstaller, 'findExecutable')
      .mockImplementation((tool) => `/usr/bin/${tool}`);

    const first = await ToolInstaller.ensureAvailable(false);
    const second = await ToolInstaller.ensureAvailable(false);

    expect(findSpy).toHaveBeenCalledTimes(2);
    expect(second).toStrictEqual(first);
  });

  it('does not reuse no-auto-install cache when autoInstall mode changes', async () => {
    vi.spyOn(ToolInstaller, 'findExecutable').mockReturnValue(null);
    const semgrepInstallSpy = vi.spyOn(ToolInstaller, 'installSemgrep').mockReturnValue({
      success: true,
      executable: '/managed/semgrep',
    });
    const qltyInstallSpy = vi.spyOn(ToolInstaller, 'installQlty').mockReturnValue({
      success: true,
      executable: '/managed/qlty',
    });

    const noInstallResult = await ToolInstaller.ensureAvailable(false);
    const installResult = await ToolInstaller.ensureAvailable(true);

    expect(noInstallResult.semgrep.available).toBe(false);
    expect(noInstallResult.qlty.available).toBe(false);
    expect(installResult.semgrep.available).toBe(true);
    expect(installResult.semgrep.installedNow).toBe(true);
    expect(installResult.qlty.available).toBe(true);
    expect(installResult.qlty.installedNow).toBe(true);
    expect(semgrepInstallSpy).toHaveBeenCalledTimes(1);
    expect(qltyInstallSpy).toHaveBeenCalledTimes(1);
  });

  it('does not reuse cache when autoInstallSystemDeps mode changes', async () => {
    vi.spyOn(ToolInstaller, 'findExecutable').mockReturnValue(null);
    const semgrepInstallSpy = vi.spyOn(ToolInstaller, 'installSemgrep').mockReturnValue({
      success: true,
      executable: '/managed/semgrep',
    });
    const qltyInstallSpy = vi.spyOn(ToolInstaller, 'installQlty').mockReturnValue({
      success: true,
      executable: '/managed/qlty',
    });

    const first = await ToolInstaller.ensureAvailable(true, false);
    const second = await ToolInstaller.ensureAvailable(true, true);

    expect(first.semgrep.available).toBe(true);
    expect(first.qlty.available).toBe(true);
    expect(second.semgrep.available).toBe(true);
    expect(second.qlty.available).toBe(true);
    expect(semgrepInstallSpy).toHaveBeenCalledTimes(2);
    expect(qltyInstallSpy).toHaveBeenCalledTimes(2);
    expect(qltyInstallSpy).toHaveBeenNthCalledWith(1, false);
    expect(qltyInstallSpy).toHaveBeenNthCalledWith(2, true);
  });

  it('findExecutable resolves a tool from system path first', () => {
    const lookupCommand = process.platform === 'win32' ? 'where' : 'which';
    const binaryName = process.platform === 'win32' ? 'semgrep.exe' : 'semgrep';
    const toolPath = path.join(tempRoot, binaryName);
    fs.writeFileSync(toolPath, 'placeholder');

    vi.spyOn(ToolInstaller, 'isToolInstalled').mockReturnValue({ installed: true, version: 'semgrep 1.0.0' });

    ToolInstaller.setCommandRunnerForTests((command, _args) => {
      if (command === lookupCommand) {
        return createSpawnResult({ status: 0, stdout: `${toolPath}\n` });
      }
      return createSpawnResult({ status: 1, stderr: 'not found' });
    });

    const found = ToolInstaller.findExecutable('semgrep');
    expect(found).toBe(toolPath);
  });

  it('findExecutable falls back to managed path when system lookup misses', () => {
    const lookupCommand = process.platform === 'win32' ? 'where' : 'which';
    const binaryName = process.platform === 'win32' ? 'semgrep.exe' : 'semgrep';
    const managedPath = path.join(tempRoot, 'bin', binaryName);
    fs.mkdirSync(path.dirname(managedPath), { recursive: true });
    fs.writeFileSync(managedPath, 'placeholder');

    vi.spyOn(ToolInstaller, 'isToolInstalled').mockReturnValue({ installed: true, version: 'semgrep 1.0.0' });

    ToolInstaller.setCommandRunnerForTests((command, _args) => {
      if (command === lookupCommand) {
        return createSpawnResult({ status: 1, stderr: 'not found' });
      }
      return createSpawnResult({ status: 1, stderr: 'not found' });
    });

    const found = ToolInstaller.findExecutable('semgrep');
    expect(found).toBe(managedPath);
  });
});
