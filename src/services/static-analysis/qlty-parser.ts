import { LoggerService } from '../../common/logger';
import { FindingCategory, FindingRunnerId, FindingSeverity, StaticAnalysisFinding } from './types';

const STATIC_ANALYSIS_LOG_CATEGORY = 'static-analysis';

export type QltyCategoryProfile = 'check' | 'smells';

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

type SarifTaxon = {
  id?: unknown;
  name?: unknown;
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
  taxa?: SarifTaxon[];
};

export function parseQltyOutput(
  stdout: string,
  stderr: string,
  profile: QltyCategoryProfile,
  runnerId: FindingRunnerId
): StaticAnalysisFinding[] {
  let findings = parseSarif(stdout, profile, runnerId);
  if (findings.length === 0 && stderr.trim()) {
    findings = parseSarif(stderr, profile, runnerId);
  }
  if (findings.length === 0) {
    findings = parseText(`${stdout}\n${stderr}`, profile, runnerId);
  }
  return findings;
}

function parseSarif(
  output: string,
  profile: QltyCategoryProfile,
  runnerId: FindingRunnerId
): StaticAnalysisFinding[] {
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
      const rulesById = buildRuleIndex(run);
      const runResults = Array.isArray(run.results) ? run.results : [];
      for (const result of runResults) {
        const mapped = mapSarifResultToFinding(result, rulesById, profile, runnerId);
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

function parseText(
  output: string,
  profile: QltyCategoryProfile,
  runnerId: FindingRunnerId
): StaticAnalysisFinding[] {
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

    const file = normalizeFilePath(match[1]);
    const lineNumber = Number.parseInt(match[2], 10);
    const columnNumber = match[3] ? Number.parseInt(match[3], 10) : 1;
    let message = (match[4] || '').trim();

    let severity: FindingSeverity = 'warning';
    const severityMatch = /^(error|warning|info|note)\b[:\s-]*(.*)$/i.exec(message);
    if (severityMatch) {
      severity = mapSeverity(severityMatch[1]);
      message = (severityMatch[2] || '').trim() || message;
    }

    let category: FindingCategory | null = null;

    const bracketCategoryMatch = /^\[([^\]]+)\]\s*(.*)$/.exec(message);
    if (bracketCategoryMatch) {
      category = normalizeCategoryToken(bracketCategoryMatch[1], profile);
      message = (bracketCategoryMatch[2] || '').trim() || message;
    } else {
      const prefixCategoryMatch = /^([A-Za-z][A-Za-z0-9_-]{2,})\b[:\s-]+(.*)$/.exec(message);
      if (prefixCategoryMatch) {
        category = normalizeCategoryToken(prefixCategoryMatch[1], profile);
        if (category) {
          message = (prefixCategoryMatch[2] || '').trim() || message;
        }
      }
    }

    const derivedCategory = category || deriveCategory('unknown.qlty.rule', message, [], profile);
    findings.push({
      source: 'qlty',
      runnerId,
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

function buildRuleIndex(run: SarifRun): Map<string, SarifRule> {
  const rules = run.tool?.driver?.rules;
  const index = new Map<string, SarifRule>();
  if (!Array.isArray(rules)) {
    return index;
  }

  for (const rule of rules) {
    if (!rule || typeof rule !== 'object') {
      continue;
    }
    const id = readNonEmptyString(rule.id);
    if (id) {
      index.set(id, rule);
    }
  }
  return index;
}

function mapSarifResultToFinding(
  result: SarifResult,
  rulesById: Map<string, SarifRule>,
  profile: QltyCategoryProfile,
  runnerId: FindingRunnerId
): StaticAnalysisFinding | null {
  if (!result || typeof result !== 'object') {
    return null;
  }

  const ruleId = readNonEmptyString(result.ruleId) || 'unknown.qlty.rule';
  const linkedRule = rulesById.get(ruleId);

  const firstLocation = Array.isArray(result.locations) ? result.locations[0] : undefined;
  const file = normalizeFilePath(
    readNonEmptyString(firstLocation?.physicalLocation?.artifactLocation?.uri) || 'unknown.file'
  );
  const line = readPositiveInteger(firstLocation?.physicalLocation?.region?.startLine, 1);
  const column = readPositiveInteger(firstLocation?.physicalLocation?.region?.startColumn, 1);

  const message = extractMessage(result.message) || 'Qlty finding';
  const severity = mapSeverity(readNonEmptyString(result.level) || '');

  const categoryTokens: string[] = [];
  const resultCategory = readNonEmptyString(result.properties?.category);
  if (resultCategory) {
    categoryTokens.push(resultCategory);
  }

  categoryTokens.push(...readStringArray(result.properties?.tags));
  categoryTokens.push(...readStringArray(linkedRule?.properties?.tags));

  for (const taxon of Array.isArray(result.taxa) ? result.taxa : []) {
    const taxonId = readNonEmptyString(taxon?.id);
    if (taxonId) {
      categoryTokens.push(taxonId);
    }
    const taxonName = readNonEmptyString(taxon?.name);
    if (taxonName) {
      categoryTokens.push(taxonName);
    }
  }

  const linkedRuleCategory = readNonEmptyString(linkedRule?.properties?.category);
  if (linkedRuleCategory) {
    categoryTokens.push(linkedRuleCategory);
  }

  const category = deriveCategory(ruleId, message, categoryTokens, profile);
  const fixable =
    (Array.isArray(result.fixes) && result.fixes.length > 0) || result.properties?.fixable === true;

  return {
    source: 'qlty',
    runnerId,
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

function extractMessage(message: unknown): string | null {
  if (typeof message === 'string' && message.trim()) {
    return message.trim();
  }
  if (!message || typeof message !== 'object') {
    return null;
  }
  const messageText = readNonEmptyString((message as { text?: unknown }).text);
  if (messageText) {
    return messageText;
  }
  return readNonEmptyString((message as { markdown?: unknown }).markdown);
}

function mapSeverity(level: string): FindingSeverity {
  const normalized = level.trim().toLowerCase();
  if (normalized === 'error') {
    return 'error';
  }
  if (normalized === 'warning') {
    return 'warning';
  }
  return 'info';
}

function deriveCategory(
  ruleId: string,
  message: string,
  categoryTokens: string[],
  profile: QltyCategoryProfile
): FindingCategory {
  for (const token of categoryTokens) {
    const normalized = normalizeCategoryToken(token, profile);
    if (normalized) {
      return normalized;
    }
  }

  const haystack = `${ruleId} ${message}`.toLowerCase();
  const inferred = normalizeCategoryToken(haystack, profile);
  return inferred || 'quality';
}

function normalizeCategoryToken(
  token: string,
  profile: QltyCategoryProfile
): FindingCategory | null {
  const value = token.trim().toLowerCase();
  if (!value) {
    return null;
  }

  if (value.includes('security')) {
    return 'security';
  }
  if (value.includes('duplication') || value.includes('duplicate') || value.includes('clone')) {
    return 'duplication';
  }
  if (
    value.includes('complexity') ||
    value.includes('cyclomatic') ||
    value.includes('structure') ||
    value.includes('return-statements')
  ) {
    return 'complexity';
  }
  if (
    value.includes('maintainability') ||
    value.includes('quality') ||
    value.includes('performance') ||
    value.includes('lint')
  ) {
    return 'quality';
  }
  if (value.includes('style') || value.includes('format')) {
    return 'style';
  }
  if (value.includes('bug') || value.includes('correctness')) {
    return 'bug';
  }

  return profile === 'smells' ? 'quality' : null;
}

function normalizeFilePath(fileUri: string): string {
  const trimmed = fileUri.trim();
  if (!trimmed) {
    return 'unknown.file';
  }

  if (trimmed.startsWith('file://')) {
    try {
      const url = new URL(trimmed);
      const decoded = decodeURIComponent(url.pathname);
      const normalized = process.platform === 'win32' ? decoded.replace(/^\/([A-Za-z]:\/)/, '$1') : decoded;
      return normalized.split('\\').join('/');
    } catch {
      return trimmed.replace(/^file:\/\//, '').split('\\').join('/');
    }
  }

  return trimmed.split('\\').join('/');
}

function readNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function readPositiveInteger(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
}
