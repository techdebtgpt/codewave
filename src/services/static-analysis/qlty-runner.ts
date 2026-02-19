import { LoggerService } from '../../common/logger';
import { qltyInitCompleted, requiresQltyInit } from './qlty-init-helper';
import { SpawnResult, spawnAsync } from './spawn-helper';
import { parseQltyOutput } from './qlty-parser';
import { FindingSource, IToolRunner, StaticAnalysisFinding } from './types';

const STATIC_ANALYSIS_LOG_CATEGORY = 'static-analysis';

export class QltyRunner implements IToolRunner {
  readonly name: FindingSource = 'qlty';
  private static readonly bootstrappedCheckRepos = new Set<string>();

  constructor(private readonly executablePath: string) {}

  async scan(
    files: string[],
    repoPath: string,
    timeout: number
  ): Promise<{ findings: StaticAnalysisFinding[]; rawOutput: SpawnResult }> {
    if (files.length === 0) {
      LoggerService.debug('Qlty scan skipped: no files provided', {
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

    const checkArgs = this.buildCheckArgs(files);
    LoggerService.debug(`Running qlty on ${files.length} file(s)`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
      data: {
        executable: this.executablePath,
        args: checkArgs,
        cwd: repoPath,
      },
    });

    let rawOutput = await spawnAsync(this.executablePath, checkArgs, {
      cwd: repoPath,
      timeout,
    });

    if (rawOutput.timedOut) {
      LoggerService.warn(`Qlty timed out after ${timeout}ms`, {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
      return { findings: [], rawOutput };
    }

    if (requiresQltyInit(rawOutput)) {
      LoggerService.info('Qlty project not initialized. Running `qlty init` and retrying once...', {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
      const initOutput = await spawnAsync(this.executablePath, ['init'], {
        cwd: repoPath,
        timeout,
      });

      if (initOutput.timedOut) {
        LoggerService.warn(`Qlty init timed out after ${timeout}ms; skipping qlty scan`, {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        });
        return { findings: [], rawOutput };
      }

      if (qltyInitCompleted(repoPath, initOutput)) {
        rawOutput = await spawnAsync(this.executablePath, checkArgs, {
          cwd: repoPath,
          timeout,
        });
        if (rawOutput.timedOut) {
          LoggerService.warn(`Qlty timed out after ${timeout}ms`, {
            category: STATIC_ANALYSIS_LOG_CATEGORY,
          });
          return { findings: [], rawOutput };
        }
      } else {
        LoggerService.warn('Qlty init failed; skipping qlty scan.', {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
          data: {
            exitCode: initOutput.exitCode,
          },
        });
        return { findings: [], rawOutput };
      }
    }

    let findings = parseQltyOutput(rawOutput.stdout, rawOutput.stderr, 'check', 'qlty-check');

    if (this.shouldAttemptCheckBootstrap(repoPath, rawOutput, findings.length)) {
      LoggerService.info(
        'Qlty check returned no findings; attempting `qlty install` bootstrap and retrying once...',
        { category: STATIC_ANALYSIS_LOG_CATEGORY }
      );

      const bootstrapped = await this.bootstrapChecks(repoPath, timeout);
      if (bootstrapped) {
        const retryOutput = await spawnAsync(this.executablePath, checkArgs, {
          cwd: repoPath,
          timeout,
        });
        if (retryOutput.timedOut) {
          LoggerService.warn(`Qlty timed out after ${timeout}ms on post-bootstrap retry`, {
            category: STATIC_ANALYSIS_LOG_CATEGORY,
          });
          return { findings: [], rawOutput: retryOutput };
        }

        findings = parseQltyOutput(
          retryOutput.stdout,
          retryOutput.stderr,
          'check',
          'qlty-check'
        );
        rawOutput = retryOutput;
      }
    }

    LoggerService.debug(`Qlty parsed ${findings.length} finding(s)`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
      data: {
        exitCode: rawOutput.exitCode,
      },
    });

    return { findings, rawOutput };
  }

  private buildCheckArgs(files: string[]): string[] {
    return ['check', '--sarif', '--no-progress', ...files];
  }

  private shouldAttemptCheckBootstrap(
    repoPath: string,
    rawOutput: SpawnResult,
    findingsCount: number
  ): boolean {
    if (findingsCount > 0) {
      return false;
    }
    if (rawOutput.timedOut) {
      return false;
    }
    const key = this.bootstrapKey(repoPath);
    return !QltyRunner.bootstrappedCheckRepos.has(key);
  }

  private async bootstrapChecks(repoPath: string, timeout: number): Promise<boolean> {
    let installOutput = await spawnAsync(this.executablePath, ['install'], {
      cwd: repoPath,
      timeout,
    });

    if (installOutput.timedOut) {
      LoggerService.warn(`Qlty install timed out after ${timeout}ms; skipping check bootstrap`, {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
      return false;
    }

    if (requiresQltyInit(installOutput)) {
      LoggerService.info(
        'Qlty install requires project initialization. Running `qlty init` and retrying install once...',
        { category: STATIC_ANALYSIS_LOG_CATEGORY }
      );
      const initOutput = await spawnAsync(this.executablePath, ['init'], {
        cwd: repoPath,
        timeout,
      });

      if (initOutput.timedOut) {
        LoggerService.warn(`Qlty init timed out after ${timeout}ms during bootstrap`, {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        });
        return false;
      }

      if (!qltyInitCompleted(repoPath, initOutput)) {
        LoggerService.warn('Qlty init failed during check bootstrap; skipping retry.', {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
          data: {
            exitCode: initOutput.exitCode,
          },
        });
        return false;
      }

      installOutput = await spawnAsync(this.executablePath, ['install'], {
        cwd: repoPath,
        timeout,
      });
      if (installOutput.timedOut) {
        LoggerService.warn(`Qlty install timed out after ${timeout}ms on retry`, {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        });
        return false;
      }
    }

    if (installOutput.exitCode !== 0) {
      LoggerService.warn('Qlty install failed during check bootstrap; continuing without retry.', {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
        data: {
          exitCode: installOutput.exitCode,
        },
      });
      return false;
    }

    LoggerService.info('Qlty check bootstrap completed via `qlty install`.', {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
    });
    QltyRunner.bootstrappedCheckRepos.add(this.bootstrapKey(repoPath));
    return true;
  }

  private bootstrapKey(repoPath: string): string {
    return `${this.executablePath}::${repoPath}`;
  }

}
