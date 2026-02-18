// --- Enums / Unions -------------------------------------------------

export type FindingSeverity = 'error' | 'warning' | 'info';
export type FindingSource = 'semgrep' | 'qlty';
export type FindingRunnerId = 'semgrep' | 'qlty-check' | 'qlty-smells';
export type FindingCategory =
  | 'security'
  | 'quality'
  | 'complexity'
  | 'duplication'
  | 'style'
  | 'bug';

// --- Severity ranking utility ----------------------------------------

export const SEVERITY_RANK: Record<FindingSeverity, number> = {
  error: 3,
  warning: 2,
  info: 1,
};

// --- Core Finding ----------------------------------------------------

export interface StaticAnalysisFinding {
  source: FindingSource;
  runnerId: FindingRunnerId;
  file: string;
  line: number;
  column: number;
  message: string;
  severity: FindingSeverity;
  category: FindingCategory;
  ruleId: string;
  /** Semgrep-specific metadata */
  cwe?: string[];
  owasp?: string[];
  /** Qlty-specific metadata */
  fixable?: boolean;
}

// --- File Scope Resolution -------------------------------------------

export interface FileScopeResult {
  /** Validated, deduplicated file paths */
  scanFiles: string[];
  /** Files in diff but not on disk */
  skippedMissing: string[];
  /** Files skipped by exclude globs */
  skippedExcluded: string[];
  /** Files filtered by extension (future) */
  skippedUnsupported: string[];
}

// --- Tool Availability -----------------------------------------------

export interface ToolStatus {
  available: boolean;
  /** Full path to binary (managed or system) */
  executable: string | null;
  /** True if we just installed it this run */
  installedNow: boolean;
  error?: string;
}

export interface ToolAvailability {
  semgrep: ToolStatus;
  qlty: ToolStatus;
}

// --- Summary (returned by service) -----------------------------------

export interface StaticAnalysisSummary {
  available: {
    semgrep: boolean;
    qlty: boolean;
  };
  timing: {
    semgrepMs: number | null;
    qltyMs: number | null;
    toolAvailabilityMs?: number;
    scopeResolutionMs?: number;
    postProcessMs?: number;
    overheadMs?: number;
    totalMs: number;
  };
  counts: {
    total: number;
    errors: number;
    warnings: number;
    info: number;
    byCategory: Record<string, number>;
    byFile: Record<string, number>;
    byRunner: Record<FindingRunnerId, number>;
  };
  findings: StaticAnalysisFinding[];
  truncated: boolean;
  totalBeforeCap: number;
  skippedFiles: {
    missing: string[];
    excluded: string[];
    unsupported: string[];
  };
  warnings: string[];
}

// --- Raw Output Payload (for persistence) ----------------------------

export interface RawToolOutput {
  semgrep?: {
    stdout: string;
    stderr: string;
    exitCode: number | null;
    timedOut: boolean;
  };
  qlty?: {
    stdout: string;
    stderr: string;
    exitCode: number | null;
    timedOut: boolean;
  };
  qltySmells?: {
    stdout: string;
    stderr: string;
    exitCode: number | null;
    timedOut: boolean;
  };
}

// --- Config ----------------------------------------------------------

export interface StaticAnalysisConfig {
  enabled: boolean;
  /** Allow auto-installing missing tools */
  autoInstall: boolean;
  /** Allow auto-installing missing system dependencies (e.g., xz for qlty) */
  autoInstallSystemDeps: boolean;
  /** Glob patterns to exclude from scanning */
  excludedPaths: string[];
  semgrep: {
    enabled: boolean;
    /** e.g. ['auto', 'p/security-audit'] */
    rules: string[];
    /** Milliseconds */
    timeout: number;
  };
  qlty: {
    enabled: boolean;
    /** Milliseconds */
    timeout: number;
    smells: {
      enabled: boolean;
      /** Milliseconds */
      timeout: number;
      includeDuplication: boolean;
    };
  };
  /** Cap total findings (safety against token bloat) */
  maxFindings: number;
  /** Filter out below this level */
  minSeverity: FindingSeverity;
}

// --- Runner Interface (SOLID: Dependency Inversion) ------------------

export interface IToolRunner {
  readonly name: FindingSource;
  scan(
    files: string[],
    repoPath: string,
    timeout: number
  ): Promise<{
    findings: StaticAnalysisFinding[];
    rawOutput: {
      stdout: string;
      stderr: string;
      exitCode: number | null;
      timedOut: boolean;
    };
  }>;
}
