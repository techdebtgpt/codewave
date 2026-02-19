import { LoggerService } from '../../common/logger';
import { qltyInitCompleted, requiresQltyInit } from './qlty-init-helper';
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

    if (requiresQltyInit(rawOutput)) {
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

      if (qltyInitCompleted(repoPath, initOutput)) {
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

}
