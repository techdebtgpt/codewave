import { AGENT_EXPERTISE_WEIGHTS } from '../../constants/agent-weights.constants';
import type {
  FindingCategory,
  StaticAnalysisFinding,
  StaticAnalysisSummary,
} from './types';
import { SEVERITY_RANK } from './types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AgentName = keyof typeof AGENT_EXPERTISE_WEIGHTS;

export interface FormattedStaticAnalysis {
  riskProfile: string;
  agentFindings: string;
  estimatedTokens: number;
  findingsIncluded: number;
  totalFindings: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const CATEGORY_ROUTING: Record<
  FindingCategory,
  { primary: AgentName; secondary: AgentName[] }
> = {
  security: { primary: 'senior-architect', secondary: ['business-analyst', 'developer-reviewer'] },
  quality: { primary: 'developer-reviewer', secondary: ['developer-author'] },
  complexity: {
    primary: 'senior-architect',
    secondary: ['developer-author', 'developer-reviewer'],
  },
  duplication: { primary: 'senior-architect', secondary: ['developer-reviewer'] },
  style: { primary: 'developer-reviewer', secondary: [] },
  bug: { primary: 'developer-reviewer', secondary: ['developer-author', 'sdet'] },
};

/** Safety cap to prevent pathological edge cases (e.g., thousands of findings). */
export const MAX_FINDINGS_SAFETY_CAP = 200;

// ---------------------------------------------------------------------------
// formatFindingLine
// ---------------------------------------------------------------------------

const MAX_MESSAGE_LENGTH = 120;

/**
 * Format a single finding as a one-line string.
 *
 * Format: `[SEVERITY][category] file:line - message (source:ruleId) [CWE-xx] [OWASP-xx] [fixable]`
 */
export function formatFindingLine(finding: StaticAnalysisFinding): string {
  const severity = finding.severity.toUpperCase();
  const message =
    finding.message.length > MAX_MESSAGE_LENGTH
      ? finding.message.slice(0, MAX_MESSAGE_LENGTH) + '...'
      : finding.message;

  let line = `[${severity}][${finding.category}] ${finding.file}:${finding.line} - ${message} (${finding.source}:${finding.ruleId})`;

  if (finding.cwe && finding.cwe.length > 0) {
    line += ` [${finding.cwe[0]}]`;
  }
  if (finding.owasp && finding.owasp.length > 0) {
    line += ` [${finding.owasp[0]}]`;
  }
  if (finding.fixable) {
    line += ' [fixable]';
  }

  return line;
}

// ---------------------------------------------------------------------------
// buildRiskProfile
// ---------------------------------------------------------------------------

/**
 * Build a rule-based risk profile string from a static analysis summary.
 * No LLM call — pure counting logic.
 */
export function buildRiskProfile(summary: StaticAnalysisSummary): string {
  const { counts } = summary;

  // Risk level
  let riskLevel: string;
  let riskReason: string;
  if (counts.errors >= 3) {
    riskLevel = 'HIGH';
    riskReason = `${counts.errors} errors detected`;
  } else if (counts.errors >= 1) {
    riskLevel = 'MEDIUM';
    riskReason = `${counts.errors} error(s) detected`;
  } else if (counts.warnings >= 5) {
    riskLevel = 'MODERATE';
    riskReason = `${counts.warnings} warnings detected`;
  } else {
    riskLevel = 'LOW';
    riskReason = 'no critical issues detected';
  }

  // Category breakdown
  const categoryParts = Object.entries(counts.byCategory)
    .filter(([, count]) => count > 0)
    .map(([cat, count]) => `${cat}=${count}`)
    .join(', ');

  // Hotspot files (top 3 by count)
  const hotspotFiles = Object.entries(counts.byFile)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 3)
    .map(([file, count]) => `${file} (${count})`)
    .join(', ');

  const lines = [
    '--- Risk Profile ---',
    `Findings: ${counts.total} total (${counts.errors} errors, ${counts.warnings} warnings, ${counts.info} info)`,
  ];

  if (categoryParts) {
    lines.push(`By category: ${categoryParts}`);
  }
  if (hotspotFiles) {
    lines.push(`Hotspot files: ${hotspotFiles}`);
  }
  lines.push(`Risk: ${riskLevel} (${riskReason})`);
  lines.push('---');

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// filterFindingsForAgent
// ---------------------------------------------------------------------------

/**
 * Filter findings relevant to a given agent based on the CATEGORY_ROUTING table.
 *
 * - PRIMARY agent for a category gets ALL severities.
 * - SECONDARY agents get only `error` + `warning` (no `info`).
 * - Results sorted by severity desc -> file -> line.
 */
export function filterFindingsForAgent(
  findings: StaticAnalysisFinding[],
  agentName: AgentName
): StaticAnalysisFinding[] {
  const primaryCategories = new Set<FindingCategory>();
  const secondaryCategories = new Set<FindingCategory>();

  for (const [category, routing] of Object.entries(CATEGORY_ROUTING) as [
    FindingCategory,
    { primary: AgentName; secondary: AgentName[] },
  ][]) {
    if (routing.primary === agentName) {
      primaryCategories.add(category);
    } else if (routing.secondary.includes(agentName)) {
      secondaryCategories.add(category);
    }
  }

  const filtered = findings.filter((f) => {
    if (primaryCategories.has(f.category)) {
      return true; // Primary: all severities
    }
    if (secondaryCategories.has(f.category)) {
      return f.severity !== 'info'; // Secondary: error + warning only
    }
    return false;
  });

  // Sort: severity desc -> file -> line
  return filtered.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sevDiff !== 0) return sevDiff;
    const fileDiff = a.file.localeCompare(b.file);
    if (fileDiff !== 0) return fileDiff;
    return a.line - b.line;
  });
}

// ---------------------------------------------------------------------------
// formatForAgent
// ---------------------------------------------------------------------------

/**
 * Build the full formatted static analysis section for an agent's prompt.
 *
 * Combines risk profile + filtered & formatted findings.
 * All expertise-filtered findings are included, capped only at
 * MAX_FINDINGS_SAFETY_CAP for pathological edge cases.
 */
export function formatForAgent(
  summary: StaticAnalysisSummary,
  agentName: AgentName,
): FormattedStaticAnalysis {
  const riskProfile = buildRiskProfile(summary);
  const filtered = filterFindingsForAgent(summary.findings, agentName);
  const capped = filtered.slice(0, MAX_FINDINGS_SAFETY_CAP);

  const formattedLines = capped.map(
    (f, i) => `${i + 1}. ${formatFindingLine(f)}`
  );

  // Build the full section
  const header = `## Additional Context: Static Analysis Tool Results

Automated tools (Semgrep, Qlty) scanned the changed code and produced the
findings below. These are provided as supplementary context — tools can
produce false positives, and context matters. Use your professional judgment
to determine their relevance and impact on your assessment.

${riskProfile}`;

  let findingsBlock: string;
  if (formattedLines.length === 0) {
    findingsBlock = '\nNo findings relevant to your expertise were detected.';
  } else {
    const countLabel = `${formattedLines.length} of ${summary.counts.total}`;
    findingsBlock = `\n### Findings Relevant to Your Expertise (${countLabel}):\n${formattedLines.join('\n')}`;
    if (filtered.length > MAX_FINDINGS_SAFETY_CAP) {
      findingsBlock += `\n\n_(${filtered.length - MAX_FINDINGS_SAFETY_CAP} additional findings omitted — safety cap reached)_`;
    }
  }

  const agentFindings = header + findingsBlock + '\n';

  // Rough token estimate (~4 chars per token)
  const estimatedTokens = Math.ceil(agentFindings.length / 4);

  return {
    riskProfile,
    agentFindings,
    estimatedTokens,
    findingsIncluded: formattedLines.length,
    totalFindings: summary.counts.total,
  };
}

// ---------------------------------------------------------------------------
// buildRound2Reference
// ---------------------------------------------------------------------------

/**
 * Build a condensed reference for Round 2+ prompts.
 * Contains the risk profile + any error-severity findings only.
 */
export function buildRound2Reference(summary: StaticAnalysisSummary): string {
  const riskProfile = buildRiskProfile(summary);

  const errorFindings = summary.findings.filter((f) => f.severity === 'error');

  let section = `## Static Analysis Reference (Round 2+)

Full findings were provided in Round 1. Below is a summary for reference.

${riskProfile}`;

  if (errorFindings.length > 0) {
    const lines = errorFindings.map((f, i) => `${i + 1}. ${formatFindingLine(f)}`);
    section += `\n\n### Critical Findings (errors only):\n${lines.join('\n')}`;
  }

  return section + '\n';
}
