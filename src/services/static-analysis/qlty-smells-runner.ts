import fs from 'fs';
import path from 'path';
import { LoggerService } from '../../common/logger';
import { SpawnResult, spawnAsync } from './spawn-helper';
import { parseQltyOutput } from './qlty-parser';
import { FindingSource, IToolRunner, StaticAnalysisFinding } from './types';

const STATIC_ANALYSIS_LOG_CATEGORY = 'static-analysis';

export interface QltySmellsRunnerOptions {
  includeDuplication?: boolean;
}

export class QltySmellsRunner implements IToolRunner {
  readonly name: FindingSource = 'qlty';

  constructor(
    private readonly executablePath: string,
    private readonly options: QltySmellsRunnerOptions = {}
  ) {}

  async scan(
    files: string[],
    repoPath: string,
    timeout: number
  ): Promise<{ findings: StaticAnalysisFinding[]; rawOutput: SpawnResult }> {
    if (files.length === 0) {
      LoggerService.debug('Qlty smells scan skipped: no files provided', {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
      return {
        findings: [],
        rawOutput: {
          stdout: '',
          stderr: '',
          exitCode: 0,
          timedOut: false,
        },
      };
    }

    const smellsArgs = this.buildSmellsArgs(files);
    LoggerService.debug(`Running qlty smells on ${files.length} file(s)`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
      data: {
        executable: this.executablePath,
        args: smellsArgs,
        cwd: repoPath,
      },
    });

    let rawOutput = await spawnAsync(this.executablePath, smellsArgs, {
      cwd: repoPath,
      timeout,
    });

    if (rawOutput.timedOut) {
      LoggerService.warn(`Qlty smells timed out after ${timeout}ms`, {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
      return { findings: [], rawOutput };
    }

    if (this.requiresInit(rawOutput)) {
      LoggerService.info('Qlty project not initialized. Running `qlty init` and retrying smells once...', {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
      const initOutput = await spawnAsync(this.executablePath, ['init'], {
        cwd: repoPath,
        timeout,
      });

      if (initOutput.timedOut) {
        LoggerService.warn(`Qlty init timed out after ${timeout}ms; skipping qlty smells scan`, {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        });
        return { findings: [], rawOutput };
      }

      if (this.initCompleted(repoPath, initOutput)) {
        rawOutput = await spawnAsync(this.executablePath, smellsArgs, {
          cwd: repoPath,
          timeout,
        });
        if (rawOutput.timedOut) {
          LoggerService.warn(`Qlty smells timed out after ${timeout}ms`, {
            category: STATIC_ANALYSIS_LOG_CATEGORY,
          });
          return { findings: [], rawOutput };
        }
      } else {
        LoggerService.warn('Qlty init failed; skipping qlty smells scan.', {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
          data: {
            exitCode: initOutput.exitCode,
          },
        });
        return { findings: [], rawOutput };
      }
    }

    const findings = parseQltyOutput(rawOutput.stdout, rawOutput.stderr, 'smells', 'qlty-smells');

    LoggerService.debug(`Qlty smells parsed ${findings.length} finding(s)`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
      data: {
        exitCode: rawOutput.exitCode,
      },
    });

    return { findings, rawOutput };
  }

  private buildSmellsArgs(files: string[]): string[] {
    const args = ['smells', '--sarif', '--quiet', '--no-snippets'];
    if (this.options.includeDuplication === false) {
      args.push('--no-duplication');
    }
    args.push(...files);
    return args;
  }

  private requiresInit(rawOutput: SpawnResult): boolean {
    const combined = `${rawOutput.stdout}\n${rawOutput.stderr}`.toLowerCase();
    const hasInitHint =
      combined.includes('not initialized') ||
      combined.includes('initialize') ||
      combined.includes('must run') ||
      combined.includes('must be set up') ||
      combined.includes('set up in this repository') ||
      combined.includes('no qlty config file found') ||
      combined.includes('try running');

    return (
      (combined.includes('qlty init') || combined.includes('try: qlty init')) && hasInitHint
    );
  }

  private initCompleted(repoPath: string, initOutput: SpawnResult): boolean {
    if (initOutput.exitCode === 0) {
      return true;
    }

    const configCandidates = [
      path.join(repoPath, '.qlty', 'qlty.toml'),
      path.join(repoPath, 'qlty.toml'),
    ];
    const configExists = configCandidates.some((candidate) => fs.existsSync(candidate));
    if (configExists) {
      LoggerService.warn(
        'Qlty init returned non-zero but config file exists; continuing as initialized.',
        {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
          data: {
            exitCode: initOutput.exitCode,
          },
        }
      );
      return true;
    }

    return false;
  }
}
