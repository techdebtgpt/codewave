import { AppConfig } from './config.interface';

const STATIC_ANALYSIS_ROOT_PATH = 'staticAnalysis';
const VALID_MIN_SEVERITY = ['error', 'warning', 'info'] as const;

export interface ConfigValidationIssue {
  path: string;
  code: string;
  message: string;
  value?: unknown;
}

export class ConfigValidationError extends Error {
  readonly issues: ConfigValidationIssue[];

  constructor(issues: ConfigValidationIssue[]) {
    super('Invalid configuration: staticAnalysis contains invalid values');
    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}

export function validateConfig(config: AppConfig): void {
  const issues: ConfigValidationIssue[] = [];
  const staticAnalysis = config?.staticAnalysis;

  if (!staticAnalysis) {
    return;
  }

  validateBoolean(issues, `${STATIC_ANALYSIS_ROOT_PATH}.enabled`, staticAnalysis.enabled);
  validateBoolean(issues, `${STATIC_ANALYSIS_ROOT_PATH}.autoInstall`, staticAnalysis.autoInstall);
  validateBoolean(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.autoInstallSystemDeps`,
    staticAnalysis.autoInstallSystemDeps
  );
  validateNonEmptyStringArray(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.excludedPaths`,
    staticAnalysis.excludedPaths
  );

  validateBoolean(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.semgrep.enabled`,
    staticAnalysis.semgrep?.enabled
  );
  validateNonEmptyStringArray(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.semgrep.rules`,
    staticAnalysis.semgrep?.rules
  );
  if (staticAnalysis.semgrep?.enabled === true && Array.isArray(staticAnalysis.semgrep?.rules)) {
    const nonEmptyRuleCount = staticAnalysis.semgrep.rules
      .filter((rule): rule is string => typeof rule === 'string')
      .map((rule) => rule.trim())
      .filter((rule) => rule.length > 0).length;

    if (nonEmptyRuleCount === 0) {
      issues.push({
        path: `${STATIC_ANALYSIS_ROOT_PATH}.semgrep.rules`,
        code: 'required_non_empty_array',
        message: 'must include at least one non-empty rule when semgrep is enabled',
        value: staticAnalysis.semgrep.rules,
      });
    }
  }
  validateIntegerMin(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.semgrep.timeout`,
    staticAnalysis.semgrep?.timeout,
    1
  );

  validateBoolean(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.qlty.enabled`,
    staticAnalysis.qlty?.enabled
  );
  validateIntegerMin(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.qlty.timeout`,
    staticAnalysis.qlty?.timeout,
    1
  );
  validateBoolean(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.qlty.smells.enabled`,
    staticAnalysis.qlty?.smells?.enabled
  );
  validateIntegerMin(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.qlty.smells.timeout`,
    staticAnalysis.qlty?.smells?.timeout,
    1
  );
  validateBoolean(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.qlty.smells.includeDuplication`,
    staticAnalysis.qlty?.smells?.includeDuplication
  );

  validateIntegerRange(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.maxFindings`,
    staticAnalysis.maxFindings,
    1,
    5000
  );
  validateEnum(
    issues,
    `${STATIC_ANALYSIS_ROOT_PATH}.minSeverity`,
    staticAnalysis.minSeverity,
    VALID_MIN_SEVERITY
  );

  if (issues.length > 0) {
    throw new ConfigValidationError(issues);
  }
}

function validateBoolean(issues: ConfigValidationIssue[], path: string, value: unknown): void {
  if (typeof value === 'boolean') {
    return;
  }

  issues.push({
    path,
    code: 'invalid_type',
    message: 'must be a boolean',
    value,
  });
}

function validateNonEmptyStringArray(
  issues: ConfigValidationIssue[],
  path: string,
  value: unknown
): void {
  if (!Array.isArray(value)) {
    issues.push({
      path,
      code: 'invalid_type',
      message: 'must be an array of non-empty strings',
      value,
    });
    return;
  }

  for (let i = 0; i < value.length; i += 1) {
    const entry = value[i];
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      issues.push({
        path: `${path}[${i}]`,
        code: 'invalid_array_item',
        message: 'must be a non-empty string',
        value: entry,
      });
    }
  }
}

function validateIntegerMin(
  issues: ConfigValidationIssue[],
  path: string,
  value: unknown,
  min: number
): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    issues.push({
      path,
      code: 'invalid_type',
      message: 'must be a finite number',
      value,
    });
    return;
  }

  if (!Number.isInteger(value)) {
    issues.push({
      path,
      code: 'invalid_integer',
      message: 'must be an integer',
      value,
    });
    return;
  }

  if (value < min) {
    issues.push({
      path,
      code: 'invalid_range',
      message: `must be greater than or equal to ${min}`,
      value,
    });
  }
}

function validateIntegerRange(
  issues: ConfigValidationIssue[],
  path: string,
  value: unknown,
  min: number,
  max: number
): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    issues.push({
      path,
      code: 'invalid_type',
      message: 'must be a finite number',
      value,
    });
    return;
  }

  if (!Number.isInteger(value)) {
    issues.push({
      path,
      code: 'invalid_integer',
      message: 'must be an integer',
      value,
    });
    return;
  }

  if (value < min || value > max) {
    issues.push({
      path,
      code: 'invalid_range',
      message: `must be between ${min} and ${max}`,
      value,
    });
  }
}

function validateEnum<T extends readonly string[]>(
  issues: ConfigValidationIssue[],
  path: string,
  value: unknown,
  allowedValues: T
): void {
  if (typeof value === 'string' && allowedValues.includes(value)) {
    return;
  }

  issues.push({
    path,
    code: 'invalid_enum',
    message: `expected one of ${allowedValues.join('|')}`,
    value,
  });
}
