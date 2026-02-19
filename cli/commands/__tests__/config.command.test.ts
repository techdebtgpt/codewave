import fs from 'fs';
import os from 'os';
import path from 'path';
import inquirer from 'inquirer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolInstaller } from '../../../src/services/static-analysis/tool-installer';
import { runConfigCommand } from '../config.command';

type PromptAnswers = Record<string, unknown>;

function mockPromptWithAnswers(answers: PromptAnswers): void {
  vi.spyOn(inquirer, 'prompt').mockImplementation(async (questions: any) => {
    const prompts = Array.isArray(questions) ? questions : [questions];
    const result: Record<string, unknown> = {};

    for (const prompt of prompts) {
      const promptName = prompt?.name;
      if (!promptName) {
        continue;
      }

      if (Object.prototype.hasOwnProperty.call(answers, promptName)) {
        result[promptName] = answers[promptName];
        continue;
      }

      if (prompt.type === 'confirm') {
        result[promptName] = prompt.default ?? false;
        continue;
      }

      if (prompt.type === 'list') {
        result[promptName] = prompt.default ?? prompt.choices?.[0]?.value ?? '';
        continue;
      }

      result[promptName] = '';
    }

    return result;
  });
}

describe('config command static analyzer setup', () => {
  let tempRoot: string;
  let previousCwd: string;

  beforeEach(() => {
    previousCwd = process.cwd();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codewave-config-command-'));
    process.chdir(tempRoot);

    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(ToolInstaller, 'ensureAvailable').mockResolvedValue({
      semgrep: {
        available: true,
        executable: '/usr/bin/semgrep',
        installedNow: false,
      },
      qlty: {
        available: true,
        executable: '/usr/bin/qlty',
        installedNow: false,
      },
    });
  });

  afterEach(() => {
    process.chdir(previousCwd);
    fs.rmSync(tempRoot, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('enables static analysis and runs installer during init when user selects yes', async () => {
    mockPromptWithAnswers({
      provider: 'openai',
      selectedModel: 'gpt-4o-mini',
      apiKey: 'sk-test-key',
      enableTracing: false,
      installStaticAnalyzers: true,
    });

    await runConfigCommand(['--init']);

    const configPath = path.join(tempRoot, '.codewave.config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));

    expect(ToolInstaller.ensureAvailable).toHaveBeenCalledWith(true, false);
    expect(config.staticAnalysis.enabled).toBe(true);
    expect(config.staticAnalysis.autoInstall).toBe(false);
  });

  it('disables static analysis and skips installer during init when user selects no', async () => {
    mockPromptWithAnswers({
      provider: 'openai',
      selectedModel: 'gpt-4o-mini',
      apiKey: 'sk-test-key',
      enableTracing: false,
      installStaticAnalyzers: false,
    });

    await runConfigCommand(['--init']);

    const configPath = path.join(tempRoot, '.codewave.config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));

    expect(ToolInstaller.ensureAvailable).not.toHaveBeenCalled();
    expect(config.staticAnalysis.enabled).toBe(false);
    expect(config.staticAnalysis.autoInstall).toBe(false);
  });
});
