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

type SarifReport = {
  runs?: SarifRun[];
};

type SarifRun = {
  results?: SarifResult[];
  tool?: {
    driver?: {
      rules?: SarifRule[];
    };
  };
};

type SarifRule = {
  id?: unknown;
  properties?: {
    tags?: unknown;
    category?: unknown;
  };
};

type SarifResult = {
  ruleId?: unknown;
  level?: unknown;
  message?: {
    text?: unknown;
    markdown?: unknown;
  } | unknown;
  locations?: Array<{
    physicalLocation?: {
      artifactLocation?: {
        uri?: unknown;
      };
      region?: {
        startLine?: unknown;
        startColumn?: unknown;
      };
    };
  }>;
  properties?: {
    category?: unknown;
    tags?: unknown;
    fixable?: unknown;
  };
  fixes?: unknown;
};

export class QltyRunner implements IToolRunner {
  readonly name: FindingSource = 'qlty';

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

    if (this.requiresInit(rawOutput)) {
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

      if (initOutput.exitCode === 0) {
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

    let findings = this.parseSarif(rawOutput.stdout);
    if (findings.length === 0 && rawOutput.stderr.trim()) {
      findings = this.parseSarif(rawOutput.stderr);
    }
    if (findings.length === 0) {
      findings = this.parseText(`${rawOutput.stdout}\n${rawOutput.stderr}`);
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

  private requiresInit(rawOutput: SpawnResult): boolean {
    const combined = `${rawOutput.stdout}\n${rawOutput.stderr}`.toLowerCase();
    return (
      combined.includes('qlty init') &&
      (combined.includes('not initialized') ||
        combined.includes('initialize') ||
        combined.includes('must run'))
    );
  }

  private parseSarif(output: string): StaticAnalysisFinding[] {
    if (!output || !output.trim()) {
      return [];
    }

    try {
      const parsed = JSON.parse(output) as SarifReport;
      if (!parsed || !Array.isArray(parsed.runs)) {
        return [];
      }

      const findings: StaticAnalysisFinding[] = [];
      for (const run of parsed.runs) {
        const rulesById = this.buildRuleIndex(run);
        const runResults = Array.isArray(run.results) ? run.results : [];
        for (const result of runResults) {
          const mapped = this.mapSarifResultToFinding(result, rulesById);
          if (mapped) {
            findings.push(mapped);
          }
        }
      }
      return findings;
    } catch (error) {
      LoggerService.debug('Qlty SARIF parse failed; trying text fallback', {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
        data: {
          error: error instanceof Error ? error.message : String(error),
        },
      });
      return [];
    }
  }

  private parseText(output: string): StaticAnalysisFinding[] {
    if (!output || !output.trim()) {
      return [];
    }

    const findings: StaticAnalysisFinding[] = [];
    const lines = output.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        continue;
      }

      const match = /^(.+?):(\d+)(?::(\d+))?\s+(.*)$/.exec(line);
      if (!match) {
        continue;
      }

      const file = this.normalizeFilePath(match[1]);
      const lineNumber = Number.parseInt(match[2], 10);
      const columnNumber = match[3] ? Number.parseInt(match[3], 10) : 1;
      let message = (match[4] || '').trim();

      let severity: FindingSeverity = 'warning';
      const severityMatch = /^(error|warning|info|note)\b[:\s-]*(.*)$/i.exec(message);
      if (severityMatch) {
        severity = this.mapSeverity(severityMatch[1]);
        message = (severityMatch[2] || '').trim() || message;
      }

      let category: FindingCategory | null = null;

      const bracketCategoryMatch = /^\[([^\]]+)\]\s*(.*)$/.exec(message);
      if (bracketCategoryMatch) {
        category = this.normalizeCategoryToken(bracketCategoryMatch[1]);
        message = (bracketCategoryMatch[2] || '').trim() || message;
      } else {
        const prefixCategoryMatch = /^([A-Za-z][A-Za-z0-9_-]{2,})\b[:\s-]+(.*)$/.exec(message);
        if (prefixCategoryMatch) {
          category = this.normalizeCategoryToken(prefixCategoryMatch[1]);
          if (category) {
            message = (prefixCategoryMatch[2] || '').trim() || message;
          }
        }
      }

      const derivedCategory = category || this.deriveCategory('unknown.qlty.rule', message, []);
      findings.push({
        source: 'qlty',
        file: file || 'unknown.file',
        line: Number.isInteger(lineNumber) && lineNumber > 0 ? lineNumber : 1,
        column: Number.isInteger(columnNumber) && columnNumber > 0 ? columnNumber : 1,
        message: message || 'Qlty finding',
        severity,
        category: derivedCategory,
        ruleId: `qlty.text.${derivedCategory}`,
      });
    }

    return findings;
  }

  private buildRuleIndex(run: SarifRun): Map<string, SarifRule> {
    const rules = run.tool?.driver?.rules;
    const index = new Map<string, SarifRule>();
    if (!Array.isArray(rules)) {
      return index;
    }

    for (const rule of rules) {
      if (!rule || typeof rule !== 'object') {
        continue;
      }
      const id = this.readNonEmptyString(rule.id);
      if (id) {
        index.set(id, rule);
      }
    }
    return index;
  }

  private mapSarifResultToFinding(
    result: SarifResult,
    rulesById: Map<string, SarifRule>
  ): StaticAnalysisFinding | null {
    if (!result || typeof result !== 'object') {
      return null;
    }

    const ruleId = this.readNonEmptyString(result.ruleId) || 'unknown.qlty.rule';
    const linkedRule = rulesById.get(ruleId);

    const firstLocation = Array.isArray(result.locations) ? result.locations[0] : undefined;
    const file = this.normalizeFilePath(
      this.readNonEmptyString(firstLocation?.physicalLocation?.artifactLocation?.uri) || 'unknown.file'
    );
    const line = this.readPositiveInteger(firstLocation?.physicalLocation?.region?.startLine, 1);
    const column = this.readPositiveInteger(firstLocation?.physicalLocation?.region?.startColumn, 1);

    const message = this.extractMessage(result.message) || 'Qlty finding';
    const severity = this.mapSeverity(this.readNonEmptyString(result.level) || '');

    const categoryTokens: string[] = [];
    const resultCategory = this.readNonEmptyString(result.properties?.category);
    if (resultCategory) {
      categoryTokens.push(resultCategory);
    }

    categoryTokens.push(...this.readStringArray(result.properties?.tags));
    categoryTokens.push(...this.readStringArray(linkedRule?.properties?.tags));

    const linkedRuleCategory = this.readNonEmptyString(linkedRule?.properties?.category);
    if (linkedRuleCategory) {
      categoryTokens.push(linkedRuleCategory);
    }

    const category = this.deriveCategory(ruleId, message, categoryTokens);
    const fixable =
      (Array.isArray(result.fixes) && result.fixes.length > 0) || result.properties?.fixable === true;

    return {
      source: 'qlty',
      file: file || 'unknown.file',
      line,
      column,
      message,
      severity,
      category,
      ruleId,
      fixable: fixable ? true : undefined,
    };
  }

  private extractMessage(message: unknown): string | null {
    if (typeof message === 'string' && message.trim()) {
      return message.trim();
    }
    if (!message || typeof message !== 'object') {
      return null;
    }
    const messageText = this.readNonEmptyString((message as { text?: unknown }).text);
    if (messageText) {
      return messageText;
    }
    return this.readNonEmptyString((message as { markdown?: unknown }).markdown);
  }

  private mapSeverity(level: string): FindingSeverity {
    const normalized = level.trim().toLowerCase();
    if (normalized === 'error') {
      return 'error';
    }
    if (normalized === 'warning') {
      return 'warning';
    }
    return 'info';
  }

  private deriveCategory(
    ruleId: string,
    message: string,
    categoryTokens: string[]
  ): FindingCategory {
    for (const token of categoryTokens) {
      const normalized = this.normalizeCategoryToken(token);
      if (normalized) {
        return normalized;
      }
    }

    const haystack = `${ruleId} ${message}`.toLowerCase();
    const inferred = this.normalizeCategoryToken(haystack);
    return inferred || 'quality';
  }

  private normalizeCategoryToken(token: string): FindingCategory | null {
    const value = token.trim().toLowerCase();
    if (!value) {
      return null;
    }

    if (value.includes('security')) {
      return 'security';
    }
    if (
      value.includes('maintainability') ||
      value.includes('quality') ||
      value.includes('performance')
    ) {
      return 'quality';
    }
    if (value.includes('duplication')) {
      return 'duplication';
    }
    if (value.includes('complexity')) {
      return 'complexity';
    }
    if (value.includes('style') || value.includes('format')) {
      return 'style';
    }
    if (value.includes('bug') || value.includes('correctness')) {
      return 'bug';
    }

    return null;
  }

  private normalizeFilePath(fileUri: string): string {
    const trimmed = fileUri.trim();
    if (!trimmed) {
      return 'unknown.file';
    }

    if (trimmed.startsWith('file://')) {
      try {
        const url = new URL(trimmed);
        const decoded = decodeURIComponent(url.pathname);
        const normalized = process.platform === 'win32'
          ? decoded.replace(/^\/([A-Za-z]:\/)/, '$1')
          : decoded;
        return normalized.split('\\').join('/');
      } catch {
        return trimmed.replace(/^file:\/\//, '').split('\\').join('/');
      }
    }

    return trimmed.split('\\').join('/');
  }

  private readNonEmptyString(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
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

  private readPositiveInteger(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
  }
}
