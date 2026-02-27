import { LoggerService } from '../../common/logger';
import { FileScopeResolver } from './file-scope-resolver';
import { ToolInstaller } from './tool-installer';
import { buildToolRunnerPlans, ToolRunnerPlan } from './tool-runner-registry';
import {
  findingMatchesChangedLines,
  parseChangedLineRangesFromUnifiedDiff,
} from './changed-lines-scope';
import {
  FindingSeverity,
  IToolRunner,
  RawToolOutput,
  SEVERITY_RANK,
  StaticAnalysisConfig,
  StaticAnalysisFinding,
  StaticAnalysisSummary,
  ToolAvailability,
} from './types';

const STATIC_ANALYSIS_LOG_CATEGORY = 'static-analysis';
const ALWAYS_EXCLUDED_TEST_PATTERNS = [
  '**/__tests__/**',
  '**/test/**',
  '**/tests/**',
  '**/*.test.*',
  '**/*.spec.*',
  '**/*_test.*',
  '**/*_spec.*',
];
const STATIC_ANALYSIS_SETUP_HINT =
  "Run 'codewave config --init' and choose 'Yes' for static analyzer installation to enable Semgrep/Qlty.";
const STATIC_ANALYSIS_TOOLS_MISSING_WARNING =
  'Static analysis requested, but tools are not installed. Continuing without unavailable analyzers.';

export type StaticAnalysisOutputMode = 'single' | 'batch' | 'mcp';

export interface StaticAnalysisResult {
  summary: StaticAnalysisSummary;
  rawOutputs: RawToolOutput;
}

export interface StaticAnalysisInput {
  commitDiff?: string;
}

interface PlanExecutionResult {
  plan: ToolRunnerPlan;
  elapsedMs: number;
  findings: StaticAnalysisFinding[];
  rawOutput?: {
    stdout: string;
    stderr: string;
    exitCode: number | null;
    timedOut: boolean;
  };
  error?: unknown;
}

export class StaticAnalysisService {
  static async analyze(
    filesChanged: string[],
    repoPath: string,
    config: StaticAnalysisConfig,
    input: StaticAnalysisInput = {}
  ): Promise<StaticAnalysisResult> {
    const startTime = Date.now();
    const warnings: string[] = [];
    const rawOutputs: RawToolOutput = {};
    let toolAvailabilityMs = 0;
    let scopeResolutionMs = 0;
    let postProcessMs = 0;
    let effectiveAvailability = { semgrep: false, qlty: false };
    let availability: ToolAvailability = {
      semgrep: { available: false, executable: null, installedNow: false },
      qlty: { available: false, executable: null, installedNow: false },
    };

    if (!config.enabled) {
      const totalMs = Date.now() - startTime;
      return {
        summary: this.buildEmptySummary({
          availability: effectiveAvailability,
          totalMs,
          toolAvailabilityMs,
          scopeResolutionMs,
          postProcessMs,
          overheadMs: totalMs,
          warnings: ['Static analysis disabled by configuration.'],
        }),
        rawOutputs,
      };
    }

    const availabilityStart = Date.now();
    try {
      if (config.autoInstall) {
        warnings.push(
          `staticAnalysis.autoInstall=true is deprecated and ignored during evaluation. Runtime auto-install is disabled. ${STATIC_ANALYSIS_SETUP_HINT}`
        );
      }

      availability = await ToolInstaller.ensureAvailable(false, config.autoInstallSystemDeps);
    } catch (error) {
      warnings.push(
        `Tool availability check failed: ${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      toolAvailabilityMs = Date.now() - availabilityStart;
    }

    const toolRunnerPlans = this.getToolRunnerPlans(config, availability);

    effectiveAvailability = {
      semgrep: toolRunnerPlans.some((plan) => plan.source === 'semgrep' && plan.runnable),
      qlty: toolRunnerPlans.some((plan) => plan.source === 'qlty' && plan.runnable),
    };

    for (const plan of toolRunnerPlans) {
      warnings.push(...plan.warnings);
    }

    const requestedButUnavailable =
      (config.semgrep.enabled && !availability.semgrep.available) ||
      (config.qlty.enabled && !availability.qlty.available);
    if (requestedButUnavailable) {
      warnings.push(STATIC_ANALYSIS_TOOLS_MISSING_WARNING, STATIC_ANALYSIS_SETUP_HINT);
    }

    const scopeStart = Date.now();
    const scope = FileScopeResolver.resolve(
      filesChanged,
      repoPath,
      this.mergeExcludedPaths(config.excludedPaths)
    );
    scopeResolutionMs = Date.now() - scopeStart;
    if (scope.scanFiles.length === 0) {
      warnings.push('No eligible commit files for static analysis after scope resolution.');
      const totalMs = Date.now() - startTime;
      return {
        summary: this.buildEmptySummary({
          availability: effectiveAvailability,
          skippedFiles: scope,
          totalMs,
          toolAvailabilityMs,
          scopeResolutionMs,
          postProcessMs,
          overheadMs: Math.max(0, totalMs - toolAvailabilityMs - scopeResolutionMs),
          warnings,
        }),
        rawOutputs,
      };
    }

    const runnablePlans = toolRunnerPlans.filter((plan) => plan.runnable && plan.createRunner);

    if (runnablePlans.length === 0) {
      warnings.push('No static analysis runners available to execute.');
      const totalMs = Date.now() - startTime;
      return {
        summary: this.buildEmptySummary({
          availability: effectiveAvailability,
          skippedFiles: scope,
          totalMs,
          toolAvailabilityMs,
          scopeResolutionMs,
          postProcessMs,
          overheadMs: Math.max(0, totalMs - toolAvailabilityMs - scopeResolutionMs),
          warnings,
        }),
        rawOutputs,
      };
    }

    let semgrepMs = 0;
    let qltyMs = 0;
    let sawSemgrep = false;
    let sawQlty = false;
    const allFindings: StaticAnalysisFinding[] = [];
    const semgrepPlan = runnablePlans.find((plan) => plan.id === 'semgrep') ?? null;
    const qltyCheckPlan = runnablePlans.find((plan) => plan.id === 'qlty-check') ?? null;
    const qltySmellsPlan = runnablePlans.find((plan) => plan.id === 'qlty-smells') ?? null;

    const semgrepExecutionPromise = semgrepPlan
      ? this.executePlan(semgrepPlan, scope.scanFiles, repoPath)
      : Promise.resolve<PlanExecutionResult | null>(null);

    const qltyExecutionPromise = this.executeQltyPipeline(
      qltyCheckPlan,
      qltySmellsPlan,
      scope.scanFiles,
      repoPath
    );

    const [semgrepExecution, qltyExecutions] = await Promise.all([
      semgrepExecutionPromise,
      qltyExecutionPromise,
    ]);

    const orderedExecutions = [semgrepExecution, ...qltyExecutions].filter(
      (execution): execution is PlanExecutionResult => execution !== null
    );

    for (const execution of orderedExecutions) {
      const { plan, elapsedMs } = execution;

      if (execution.error) {
        warnings.push(
          `${plan.id} scan failed: ${
            execution.error instanceof Error ? execution.error.message : String(execution.error)
          }`
        );
        continue;
      }

      allFindings.push(...execution.findings);

      if (plan.source === 'semgrep') {
        sawSemgrep = true;
        semgrepMs += elapsedMs;
        rawOutputs.semgrep = execution.rawOutput;
        const semgrepStdout = execution.rawOutput?.stdout || '';
        warnings.push(...this.extractSemgrepEngineWarnings(semgrepStdout));
      } else if (plan.id === 'qlty-check') {
        sawQlty = true;
        qltyMs += elapsedMs;
        rawOutputs.qlty = execution.rawOutput;
      } else if (plan.id === 'qlty-smells') {
        sawQlty = true;
        qltyMs += elapsedMs;
        rawOutputs.qltySmells = execution.rawOutput;
      }
    }

    const postProcessStart = Date.now();
    const changedLineFiltered = this.filterByChangedLines(
      allFindings,
      repoPath,
      input.commitDiff,
      warnings
    );
    const deduplicated = this.deduplicate(changedLineFiltered);
    const severityFiltered = this.filterByMinSeverity(deduplicated, config.minSeverity);
    const sorted = this.sortFindings(severityFiltered);
    const totalBeforeCap = sorted.length;
    const findings = sorted.slice(0, config.maxFindings);
    const truncated = totalBeforeCap > config.maxFindings;

    if (truncated) {
      warnings.push(`Showing ${findings.length} of ${totalBeforeCap} findings (cap: ${config.maxFindings}).`);
    }
    postProcessMs = Date.now() - postProcessStart;
    const totalMs = Date.now() - startTime;
    const semgrepTiming = sawSemgrep ? semgrepMs : null;
    const qltyTiming = sawQlty ? qltyMs : null;
    const runnerMs = Math.max(semgrepTiming || 0, qltyTiming || 0);
    const overheadMs = Math.max(
      0,
      totalMs - toolAvailabilityMs - scopeResolutionMs - postProcessMs - runnerMs
    );

    const summary: StaticAnalysisSummary = {
      available: effectiveAvailability,
      timing: {
        semgrepMs: semgrepTiming,
        qltyMs: qltyTiming,
        toolAvailabilityMs,
        scopeResolutionMs,
        postProcessMs,
        overheadMs,
        totalMs,
      },
      counts: this.buildCounts(findings),
      findings,
      truncated,
      totalBeforeCap,
      skippedFiles: {
        missing: scope.skippedMissing,
        excluded: scope.skippedExcluded,
        unsupported: scope.skippedUnsupported,
      },
      warnings: this.normalizeWarnings(warnings),
    };

    return { summary, rawOutputs };
  }

  static logOutput(summary: StaticAnalysisSummary, outputMode: StaticAnalysisOutputMode): void {
    if (summary.counts.total === 0) {
      if (outputMode === 'single' || summary.warnings.length > 0) {
        LoggerService.info('Static analysis completed with no findings.', {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        });
      }

      for (const warning of summary.warnings) {
        LoggerService.warn(warning, { category: STATIC_ANALYSIS_LOG_CATEGORY });
      }
      return;
    }

    LoggerService.info(
      `Static analysis found ${summary.counts.total} finding(s) (${summary.counts.errors} errors, ${summary.counts.warnings} warnings, ${summary.counts.info} info).`,
      {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
        data: {
          outputMode,
          timingMs: summary.timing.totalMs,
        },
      }
    );

    const byRunnerSummary = Object.entries(summary.counts.byRunner)
      .map(([runnerId, count]) => `${runnerId}=${count}`)
      .join(', ');
    if (byRunnerSummary) {
      LoggerService.info(`Static analysis findings by runner: ${byRunnerSummary}`, {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
      });
    }

    for (const warning of summary.warnings) {
      LoggerService.warn(warning, { category: STATIC_ANALYSIS_LOG_CATEGORY });
    }

    if (outputMode !== 'single') {
      return;
    }

    for (const finding of summary.findings) {
      const runnerLabel =
        finding.runnerId === finding.source
          ? finding.source
          : `${finding.source}:${finding.runnerId}`;
      LoggerService.info(
        `[${finding.severity}][${finding.category}][${runnerLabel}] ${finding.file}:${finding.line}:${finding.column} ${finding.ruleId} - ${finding.message}`,
        { category: STATIC_ANALYSIS_LOG_CATEGORY }
      );
    }
  }

  private static buildEmptySummary(args: {
    availability: {
      semgrep: boolean;
      qlty: boolean;
    };
    skippedFiles?: {
      scanFiles: string[];
      skippedMissing: string[];
      skippedExcluded: string[];
      skippedUnsupported: string[];
    };
    totalMs: number;
    toolAvailabilityMs: number;
    scopeResolutionMs: number;
    postProcessMs: number;
    overheadMs: number;
    warnings: string[];
  }): StaticAnalysisSummary {
    return {
      available: args.availability,
      timing: {
        semgrepMs: null,
        qltyMs: null,
        toolAvailabilityMs: args.toolAvailabilityMs,
        scopeResolutionMs: args.scopeResolutionMs,
        postProcessMs: args.postProcessMs,
        overheadMs: args.overheadMs,
        totalMs: args.totalMs,
      },
      counts: {
        total: 0,
        errors: 0,
        warnings: 0,
        info: 0,
        byCategory: {},
        byFile: {},
        byRunner: {
          semgrep: 0,
          'qlty-check': 0,
          'qlty-smells': 0,
        },
      },
      findings: [],
      truncated: false,
      totalBeforeCap: 0,
      skippedFiles: {
        missing: args.skippedFiles?.skippedMissing || [],
        excluded: args.skippedFiles?.skippedExcluded || [],
        unsupported: args.skippedFiles?.skippedUnsupported || [],
      },
      warnings: this.normalizeWarnings(args.warnings),
    };
  }

  private static extractSemgrepEngineWarnings(stdout: string): string[] {
    if (!stdout || !stdout.trim()) {
      return [];
    }

    try {
      const parsed = JSON.parse(stdout) as {
        errors?: Array<{
          message?: unknown;
          rule_id?: unknown;
          path?: unknown;
        }>;
      };

      if (!Array.isArray(parsed.errors) || parsed.errors.length === 0) {
        return [];
      }

      let suppressedProEngineWarnings = 0;
      const actionableErrors = parsed.errors.filter((entry) => {
        const message = this.readSingleLineString(entry.message) || '';
        if (this.isProEngineOnlySemgrepWarning(message)) {
          suppressedProEngineWarnings += 1;
          return false;
        }
        return true;
      });

      if (suppressedProEngineWarnings > 0) {
        LoggerService.debug(
          `Suppressed ${suppressedProEngineWarnings} Semgrep Pro-engine-only warning(s).`,
          { category: STATIC_ANALYSIS_LOG_CATEGORY }
        );
      }

      if (actionableErrors.length === 0) {
        return [];
      }

      const maxWarnings = 5;
      const warnings = actionableErrors.slice(0, maxWarnings).map((entry) => {
        const message = this.readSingleLineString(entry.message) || 'Unknown Semgrep engine warning.';
        const ruleId = this.readSingleLineString(entry.rule_id);
        const filePath = this.readSingleLineString(entry.path);

        const parts = ['Semgrep engine warning'];
        if (ruleId) {
          parts.push(`rule: ${ruleId}`);
        }
        if (filePath) {
          parts.push(`file: ${filePath}`);
        }

        return `${parts.join(' | ')} | ${message}`;
      });

      if (actionableErrors.length > maxWarnings) {
        warnings.push(
          `Semgrep reported ${actionableErrors.length - maxWarnings} additional engine warning(s).`
        );
      }

      return warnings;
    } catch {
      return [];
    }
  }

  private static isProEngineOnlySemgrepWarning(message: string): boolean {
    const normalized = message.toLowerCase();
    return (
      normalized.includes('only supported in the pro engine') ||
      normalized.includes('requires semgrep pro engine') ||
      normalized.includes('only available in the pro engine')
    );
  }

  private static readSingleLineString(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }

    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }

    return trimmed.replace(/\s+/g, ' ');
  }

  private static normalizeWarnings(warnings: string[]): string[] {
    return Array.from(new Set(warnings.map((warning) => warning.trim()).filter(Boolean)));
  }

  private static mergeExcludedPaths(configExcludedPaths: string[]): string[] {
    const merged = new Set<string>();
    for (const pattern of configExcludedPaths || []) {
      if (typeof pattern === 'string' && pattern.trim()) {
        merged.add(pattern.trim());
      }
    }
    for (const pattern of ALWAYS_EXCLUDED_TEST_PATTERNS) {
      merged.add(pattern);
    }
    return Array.from(merged);
  }

  private static getToolRunnerPlans(config: StaticAnalysisConfig, availability: ToolAvailability) {
    return buildToolRunnerPlans(config, availability);
  }

  private static async executePlan(
    plan: ToolRunnerPlan,
    scanFiles: string[],
    repoPath: string
  ): Promise<PlanExecutionResult> {
    const runner: IToolRunner = plan.createRunner!();
    const toolStart = Date.now();
    try {
      const result = await runner.scan(scanFiles, repoPath, plan.timeoutMs);
      return {
        plan,
        elapsedMs: Date.now() - toolStart,
        findings: result.findings,
        rawOutput: result.rawOutput,
      };
    } catch (error) {
      return {
        plan,
        elapsedMs: Date.now() - toolStart,
        findings: [],
        error,
      };
    }
  }

  private static async executeQltyPipeline(
    qltyCheckPlan: ToolRunnerPlan | null,
    qltySmellsPlan: ToolRunnerPlan | null,
    scanFiles: string[],
    repoPath: string
  ): Promise<PlanExecutionResult[]> {
    const executions: PlanExecutionResult[] = [];

    if (qltyCheckPlan) {
      executions.push(await this.executePlan(qltyCheckPlan, scanFiles, repoPath));
    }

    if (qltySmellsPlan) {
      executions.push(await this.executePlan(qltySmellsPlan, scanFiles, repoPath));
    }

    return executions;
  }

  private static filterByChangedLines(
    findings: StaticAnalysisFinding[],
    repoPath: string,
    commitDiff: string | undefined,
    warnings: string[]
  ): StaticAnalysisFinding[] {
    if (findings.length === 0) {
      return findings;
    }

    if (!commitDiff || !commitDiff.trim()) {
      warnings.push('Changed-line filtering skipped: commit diff was not provided.');
      return findings;
    }

    const parsed = parseChangedLineRangesFromUnifiedDiff(commitDiff);
    if (!parsed.parseable) {
      warnings.push('Changed-line filtering skipped: commit diff could not be parsed.');
      return findings;
    }

    const filtered = findings.filter((finding) =>
      findingMatchesChangedLines(finding.file, finding.line, parsed.rangesByFile, repoPath)
    );
    const droppedCount = findings.length - filtered.length;

    if (droppedCount > 0) {
      warnings.push(
        `Changed-line filtering dropped ${droppedCount} finding(s) without a changed line match.`
      );
    }

    return filtered;
  }

  private static deduplicate(findings: StaticAnalysisFinding[]): StaticAnalysisFinding[] {
    const unique = new Map<string, StaticAnalysisFinding>();
    for (const finding of findings) {
      const key = [
        finding.runnerId,
        finding.source,
        finding.file,
        finding.line,
        finding.column,
        finding.category,
        finding.ruleId,
        finding.message,
      ].join('|');

      if (!unique.has(key)) {
        unique.set(key, finding);
      }
    }
    return Array.from(unique.values());
  }

  private static filterByMinSeverity(
    findings: StaticAnalysisFinding[],
    minSeverity: FindingSeverity
  ): StaticAnalysisFinding[] {
    const minRank = SEVERITY_RANK[minSeverity];
    return findings.filter((finding) => SEVERITY_RANK[finding.severity] >= minRank);
  }

  private static sortFindings(findings: StaticAnalysisFinding[]): StaticAnalysisFinding[] {
    return [...findings].sort((a, b) => {
      const bySeverity = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
      if (bySeverity !== 0) {
        return bySeverity;
      }

      const byFile = a.file.localeCompare(b.file);
      if (byFile !== 0) {
        return byFile;
      }

      const byLine = a.line - b.line;
      if (byLine !== 0) {
        return byLine;
      }

      return a.column - b.column;
    });
  }

  private static buildCounts(findings: StaticAnalysisFinding[]): StaticAnalysisSummary['counts'] {
    const counts = {
      total: findings.length,
      errors: 0,
      warnings: 0,
      info: 0,
      byCategory: {} as Record<string, number>,
      byFile: {} as Record<string, number>,
      byRunner: {
        semgrep: 0,
        'qlty-check': 0,
        'qlty-smells': 0,
      } as Record<'semgrep' | 'qlty-check' | 'qlty-smells', number>,
    };

    for (const finding of findings) {
      if (finding.severity === 'error') {
        counts.errors += 1;
      } else if (finding.severity === 'warning') {
        counts.warnings += 1;
      } else {
        counts.info += 1;
      }

      counts.byCategory[finding.category] = (counts.byCategory[finding.category] || 0) + 1;
      counts.byFile[finding.file] = (counts.byFile[finding.file] || 0) + 1;
      counts.byRunner[finding.runnerId] = (counts.byRunner[finding.runnerId] || 0) + 1;
    }

    return counts;
  }
}
