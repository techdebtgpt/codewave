import { LoggerService } from '../../common/logger';
import { SpawnResult, spawnAsync } from './spawn-helper';
import {
  FindingCategory,
  FindingSeverity,
  FindingSource,
  IToolRunner,
  StaticAnalysisFinding,
} from './types';

const STATIC_ANALYSIS_LOG_CATEGORY = 'static-analysis';

type SemgrepMetadata = {
  category?: unknown;
  cwe?: unknown;
  owasp?: unknown;
};

type SemgrepResult = {
  check_id?: unknown;
  path?: unknown;
  start?: {
    line?: unknown;
    col?: unknown;
  };
  extra?: {
    message?: unknown;
    severity?: unknown;
    metadata?: SemgrepMetadata;
  };
};

type SemgrepOutput = {
  results?: SemgrepResult[];
};

export class SemgrepRunner implements IToolRunner {
  readonly name: FindingSource = 'semgrep';

  constructor(
    private readonly executablePath: string,
    private readonly rules: string[]
  ) {}

  async scan(
    files: string[],
    repoPath: string,
    timeout: number
  ): Promise<{ findings: StaticAnalysisFinding[]; rawOutput: SpawnResult }> {
    if (files.length === 0) {
      LoggerService.debug('Semgrep scan skipped: no files provided', {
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

    const args = this.buildArgs(files);
    LoggerService.debug(`Running semgrep on ${files.length} file(s)`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
      data: {
        executable: this.executablePath,
        args,
        cwd: repoPath,
      },
    });

    const rawOutput = await spawnAsync(this.executablePath, args, {
      cwd: repoPath,
      timeout,
    });

    if (rawOutput.timedOut) {
      LoggerService.warn(`Semgrep timed out after ${timeout}ms`, {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
      return { findings: [], rawOutput };
    }

    const findings = this.parseOutput(rawOutput.stdout);
    LoggerService.debug(`Semgrep parsed ${findings.length} finding(s)`, {
      category: STATIC_ANALYSIS_LOG_CATEGORY,
      data: {
        exitCode: rawOutput.exitCode,
      },
    });

    return { findings, rawOutput };
  }

  private buildArgs(files: string[]): string[] {
    const args = ['scan', '--json', '--quiet', '--oss-only'];

    for (const rule of this.rules) {
      if (rule && rule.trim()) {
        args.push('--config', rule.trim());
      }
    }

    args.push(...files);
    return args;
  }

  private parseOutput(jsonString: string): StaticAnalysisFinding[] {
    if (!jsonString || !jsonString.trim()) {
      return [];
    }

    try {
      const parsed = JSON.parse(jsonString) as SemgrepOutput;
      if (!parsed || !Array.isArray(parsed.results)) {
        LoggerService.warn('Semgrep output missing results array; skipping parse', {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        });
        return [];
      }

      const findings: StaticAnalysisFinding[] = [];
      for (const result of parsed.results) {
        const mapped = this.mapResultToFinding(result);
        if (mapped) {
          findings.push(mapped);
        }
      }

      return findings;
    } catch (error) {
      LoggerService.warn('Failed to parse Semgrep JSON output; returning empty findings', {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
        data: {
          error: error instanceof Error ? error.message : String(error),
        },
      });
      return [];
    }
  }

  private mapResultToFinding(result: SemgrepResult): StaticAnalysisFinding | null {
    if (!result || typeof result !== 'object') {
      return null;
    }

    const checkId = this.readNonEmptyString(result.check_id) || 'unknown.semgrep.rule';
    const file = this.readNonEmptyString(result.path) || 'unknown.file';
    const line = this.readPositiveInteger(result.start?.line, 1);
    const column = this.readPositiveInteger(result.start?.col, 1);

    const message =
      this.readNonEmptyString(result.extra?.message) || 'Semgrep finding';
    const severity = this.mapSeverity(this.readNonEmptyString(result.extra?.severity) || '');
    const metadata = result.extra?.metadata;
    const category = this.deriveCategory(checkId, metadata);

    const cwe = this.readStringArray(metadata?.cwe);
    const owasp = this.readStringArray(metadata?.owasp);

    return {
      source: 'semgrep',
      runnerId: 'semgrep',
      file,
      line,
      column,
      message,
      severity,
      category,
      ruleId: checkId,
      cwe: cwe.length > 0 ? cwe : undefined,
      owasp: owasp.length > 0 ? owasp : undefined,
    };
  }

  private deriveCategory(checkId: string, metadata?: SemgrepMetadata): FindingCategory {
    const metadataCategory = this.normalizeCategory(
      this.readNonEmptyString(metadata?.category)
    );
    if (metadataCategory) {
      return metadataCategory;
    }

    const normalizedCheckId = checkId.toLowerCase();
    if (
      normalizedCheckId.includes('security') ||
      normalizedCheckId.includes('audit')
    ) {
      return 'security';
    }
    if (
      normalizedCheckId.includes('correctness') ||
      normalizedCheckId.includes('bug')
    ) {
      return 'bug';
    }
    if (
      normalizedCheckId.includes('style') ||
      normalizedCheckId.includes('format')
    ) {
      return 'style';
    }
    if (normalizedCheckId.includes('performance')) {
      return 'quality';
    }

    return 'security';
  }

  private normalizeCategory(category: string | null): FindingCategory | null {
    if (!category) {
      return null;
    }

    const value = category.trim().toLowerCase();
    switch (value) {
      case 'security':
        return 'security';
      case 'quality':
      case 'maintainability':
      case 'performance':
        return 'quality';
      case 'complexity':
        return 'complexity';
      case 'duplication':
        return 'duplication';
      case 'style':
      case 'format':
      case 'formatting':
        return 'style';
      case 'bug':
      case 'correctness':
        return 'bug';
      default:
        return null;
    }
  }

  private mapSeverity(semgrepSeverity: string): FindingSeverity {
    switch (semgrepSeverity.trim().toUpperCase()) {
      case 'ERROR':
        return 'error';
      case 'INFO':
        return 'info';
      case 'WARNING':
        return 'warning';
      default:
        return 'warning';
    }
  }

  private readNonEmptyString(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }

  private readPositiveInteger(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0
      ? value
      : fallback;
  }

  private readStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) {
      return [];
    }

    return value
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
}
