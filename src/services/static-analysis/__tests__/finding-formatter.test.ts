import { describe, it, expect } from 'vitest';
import {
  formatFindingLine,
  buildRiskProfile,
  filterFindingsForAgent,
  formatForAgent,
  buildRound2Reference,
  CATEGORY_ROUTING,
  MAX_FINDINGS_SAFETY_CAP,
  type AgentName,
} from '../finding-formatter';
import type { StaticAnalysisFinding, StaticAnalysisSummary } from '../types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFinding(overrides: Partial<StaticAnalysisFinding> = {}): StaticAnalysisFinding {
  return {
    source: 'semgrep',
    runnerId: 'semgrep',
    file: 'src/app.ts',
    line: 10,
    column: 1,
    message: 'Some issue found',
    severity: 'warning',
    category: 'quality',
    ruleId: 'test-rule',
    ...overrides,
  };
}

function makeSummary(overrides: Partial<StaticAnalysisSummary> = {}): StaticAnalysisSummary {
  const findings = overrides.findings ?? [];
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  const info = findings.filter((f) => f.severity === 'info').length;

  const byCategory: Record<string, number> = {};
  const byFile: Record<string, number> = {};
  for (const f of findings) {
    byCategory[f.category] = (byCategory[f.category] || 0) + 1;
    byFile[f.file] = (byFile[f.file] || 0) + 1;
  }

  return {
    available: { semgrep: true, qlty: true },
    timing: { semgrepMs: 100, qltyMs: 100, totalMs: 200 },
    counts: {
      total: findings.length,
      errors,
      warnings,
      info,
      byCategory,
      byFile,
      byRunner: { semgrep: findings.length, 'qlty-check': 0, 'qlty-smells': 0 },
    },
    findings,
    truncated: false,
    totalBeforeCap: findings.length,
    skippedFiles: { missing: [], excluded: [], unsupported: [] },
    warnings: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// formatFindingLine
// ---------------------------------------------------------------------------

describe('formatFindingLine', () => {
  it('formats a basic finding', () => {
    const line = formatFindingLine(makeFinding());
    expect(line).toBe(
      '[WARNING][quality] src/app.ts:10 - Some issue found (semgrep:test-rule)'
    );
  });

  it('includes CWE suffix when present', () => {
    const line = formatFindingLine(makeFinding({ cwe: ['CWE-89', 'CWE-79'] }));
    expect(line).toContain('[CWE-89]');
    expect(line).not.toContain('[CWE-79]'); // Only first
  });

  it('includes OWASP suffix when present', () => {
    const line = formatFindingLine(makeFinding({ owasp: ['A01:2021'] }));
    expect(line).toContain('[A01:2021]');
  });

  it('includes fixable suffix when true', () => {
    const line = formatFindingLine(makeFinding({ fixable: true }));
    expect(line).toContain('[fixable]');
  });

  it('does not include fixable suffix when false or undefined', () => {
    expect(formatFindingLine(makeFinding({ fixable: false }))).not.toContain('[fixable]');
    expect(formatFindingLine(makeFinding())).not.toContain('[fixable]');
  });

  it('includes all suffixes together', () => {
    const line = formatFindingLine(
      makeFinding({ cwe: ['CWE-89'], owasp: ['A03:2021'], fixable: true })
    );
    expect(line).toContain('[CWE-89]');
    expect(line).toContain('[A03:2021]');
    expect(line).toContain('[fixable]');
  });

  it('truncates long messages at 120 chars', () => {
    const longMessage = 'A'.repeat(200);
    const line = formatFindingLine(makeFinding({ message: longMessage }));
    expect(line).toContain('A'.repeat(120) + '...');
    expect(line).not.toContain('A'.repeat(121));
  });

  it('does not truncate messages at exactly 120 chars', () => {
    const exactMessage = 'B'.repeat(120);
    const line = formatFindingLine(makeFinding({ message: exactMessage }));
    expect(line).toContain(exactMessage);
    expect(line).not.toContain('...');
  });
});

// ---------------------------------------------------------------------------
// buildRiskProfile
// ---------------------------------------------------------------------------

describe('buildRiskProfile', () => {
  it('returns LOW risk for zero findings', () => {
    const profile = buildRiskProfile(makeSummary({ findings: [] }));
    expect(profile).toContain('Risk: LOW');
    expect(profile).toContain('0 total');
  });

  it('returns HIGH risk for 3+ errors', () => {
    const findings = [
      makeFinding({ severity: 'error' }),
      makeFinding({ severity: 'error', file: 'b.ts' }),
      makeFinding({ severity: 'error', file: 'c.ts' }),
    ];
    const profile = buildRiskProfile(makeSummary({ findings }));
    expect(profile).toContain('Risk: HIGH');
    expect(profile).toContain('3 errors detected');
  });

  it('returns MEDIUM risk for 1-2 errors', () => {
    const findings = [makeFinding({ severity: 'error' })];
    const profile = buildRiskProfile(makeSummary({ findings }));
    expect(profile).toContain('Risk: MEDIUM');
  });

  it('returns MODERATE risk for 5+ warnings with no errors', () => {
    const findings = Array.from({ length: 5 }, (_, i) =>
      makeFinding({ severity: 'warning', file: `f${i}.ts` })
    );
    const profile = buildRiskProfile(makeSummary({ findings }));
    expect(profile).toContain('Risk: MODERATE');
  });

  it('returns LOW risk for few warnings and no errors', () => {
    const findings = [makeFinding({ severity: 'warning' })];
    const profile = buildRiskProfile(makeSummary({ findings }));
    expect(profile).toContain('Risk: LOW');
  });

  it('includes category breakdown', () => {
    const findings = [
      makeFinding({ category: 'security', severity: 'error' }),
      makeFinding({ category: 'quality' }),
      makeFinding({ category: 'quality', file: 'b.ts' }),
    ];
    const profile = buildRiskProfile(makeSummary({ findings }));
    expect(profile).toContain('security=1');
    expect(profile).toContain('quality=2');
  });

  it('includes hotspot files sorted by count', () => {
    const findings = [
      makeFinding({ file: 'src/auth.ts' }),
      makeFinding({ file: 'src/auth.ts', line: 20 }),
      makeFinding({ file: 'src/auth.ts', line: 30 }),
      makeFinding({ file: 'src/db.ts' }),
    ];
    const profile = buildRiskProfile(makeSummary({ findings }));
    expect(profile).toContain('src/auth.ts (3)');
    expect(profile).toContain('src/db.ts (1)');
  });
});

// ---------------------------------------------------------------------------
// filterFindingsForAgent
// ---------------------------------------------------------------------------

describe('filterFindingsForAgent', () => {
  const securityError = makeFinding({ category: 'security', severity: 'error', file: 'a.ts' });
  const securityWarning = makeFinding({ category: 'security', severity: 'warning', file: 'b.ts' });
  const securityInfo = makeFinding({ category: 'security', severity: 'info', file: 'c.ts' });
  const qualityWarning = makeFinding({ category: 'quality', severity: 'warning', file: 'd.ts' });
  const qualityInfo = makeFinding({ category: 'quality', severity: 'info', file: 'e.ts' });
  const bugError = makeFinding({ category: 'bug', severity: 'error', file: 'f.ts' });
  const styleInfo = makeFinding({ category: 'style', severity: 'info', file: 'g.ts' });
  const complexityWarning = makeFinding({ category: 'complexity', severity: 'warning', file: 'h.ts' });

  const allFindings = [
    securityError, securityWarning, securityInfo,
    qualityWarning, qualityInfo,
    bugError, styleInfo, complexityWarning,
  ];

  it('senior-architect gets all security/complexity/duplication severities (primary)', () => {
    const filtered = filterFindingsForAgent(allFindings, 'senior-architect');
    // Primary: security (all sev) + complexity (all sev) + duplication (all sev)
    expect(filtered).toContainEqual(securityError);
    expect(filtered).toContainEqual(securityWarning);
    expect(filtered).toContainEqual(securityInfo);
    expect(filtered).toContainEqual(complexityWarning);
  });

  it('developer-reviewer is primary for quality/style/bug', () => {
    const filtered = filterFindingsForAgent(allFindings, 'developer-reviewer');
    expect(filtered).toContainEqual(qualityWarning);
    expect(filtered).toContainEqual(qualityInfo); // Primary gets info
    expect(filtered).toContainEqual(styleInfo); // Primary for style
    expect(filtered).toContainEqual(bugError);
  });

  it('developer-reviewer is secondary for security/complexity/duplication — no info', () => {
    const filtered = filterFindingsForAgent(allFindings, 'developer-reviewer');
    expect(filtered).toContainEqual(securityError);
    expect(filtered).toContainEqual(securityWarning);
    expect(filtered).not.toContainEqual(securityInfo); // Secondary: no info
    expect(filtered).toContainEqual(complexityWarning);
  });

  it('business-analyst gets security as secondary — no info', () => {
    const filtered = filterFindingsForAgent(allFindings, 'business-analyst');
    expect(filtered).toContainEqual(securityError);
    expect(filtered).toContainEqual(securityWarning);
    expect(filtered).not.toContainEqual(securityInfo);
    // Should NOT get quality, bug, style, complexity
    expect(filtered).not.toContainEqual(qualityWarning);
    expect(filtered).not.toContainEqual(bugError);
  });

  it('sdet gets bug as secondary — no info', () => {
    const filtered = filterFindingsForAgent(allFindings, 'sdet');
    expect(filtered).toContainEqual(bugError);
    // Should NOT get quality, security, style, complexity
    expect(filtered).not.toContainEqual(qualityWarning);
    expect(filtered).not.toContainEqual(securityError);
  });

  it('sorts by severity desc -> file -> line', () => {
    const findings = [
      makeFinding({ severity: 'info', file: 'z.ts', line: 1, category: 'quality' }),
      makeFinding({ severity: 'error', file: 'a.ts', line: 5, category: 'quality' }),
      makeFinding({ severity: 'warning', file: 'a.ts', line: 1, category: 'quality' }),
      makeFinding({ severity: 'error', file: 'a.ts', line: 1, category: 'quality' }),
    ];
    const filtered = filterFindingsForAgent(findings, 'developer-reviewer');
    expect(filtered[0].severity).toBe('error');
    expect(filtered[0].line).toBe(1);
    expect(filtered[1].severity).toBe('error');
    expect(filtered[1].line).toBe(5);
    expect(filtered[2].severity).toBe('warning');
    expect(filtered[3].severity).toBe('info');
  });

  it('returns empty array when no categories match', () => {
    const findings = [makeFinding({ category: 'style', severity: 'info' })];
    // business-analyst has no routing for style
    const filtered = filterFindingsForAgent(findings, 'business-analyst');
    expect(filtered).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// formatForAgent
// ---------------------------------------------------------------------------

describe('formatForAgent', () => {
  it('returns formatted section with risk profile and findings', () => {
    const findings = [
      makeFinding({ category: 'quality', severity: 'error' }),
      makeFinding({ category: 'quality', severity: 'warning', file: 'b.ts' }),
    ];
    const result = formatForAgent(makeSummary({ findings }), 'developer-reviewer');
    expect(result.agentFindings).toContain('## Additional Context: Static Analysis Tool Results');
    expect(result.agentFindings).toContain('--- Risk Profile ---');
    expect(result.agentFindings).toContain('Findings Relevant to Your Expertise');
    expect(result.findingsIncluded).toBe(2);
    expect(result.totalFindings).toBe(2);
  });

  it('shows "No findings relevant" when agent has no matching findings', () => {
    const findings = [makeFinding({ category: 'style', severity: 'info' })];
    const result = formatForAgent(makeSummary({ findings }), 'business-analyst');
    expect(result.agentFindings).toContain('No findings relevant to your expertise');
    expect(result.findingsIncluded).toBe(0);
  });

  it('includes all filtered findings without truncation', () => {
    const findings = Array.from({ length: 50 }, (_, i) =>
      makeFinding({ category: 'quality', severity: 'warning', file: `f${i}.ts`, line: i })
    );
    const result = formatForAgent(makeSummary({ findings }), 'developer-reviewer');
    expect(result.findingsIncluded).toBe(50);
    expect(result.agentFindings).not.toContain('additional findings omitted');
  });

  it('respects safety cap at MAX_FINDINGS_SAFETY_CAP', () => {
    const findings = Array.from({ length: 250 }, (_, i) =>
      makeFinding({ category: 'quality', severity: 'warning', file: `f${i}.ts`, line: i })
    );
    const result = formatForAgent(makeSummary({ findings }), 'developer-reviewer');
    expect(result.findingsIncluded).toBe(MAX_FINDINGS_SAFETY_CAP);
    expect(result.agentFindings).toContain('additional findings omitted');
  });

  it('handles empty findings array', () => {
    const result = formatForAgent(makeSummary({ findings: [] }), 'developer-reviewer');
    expect(result.agentFindings).toContain('No findings relevant to your expertise');
    expect(result.findingsIncluded).toBe(0);
    expect(result.totalFindings).toBe(0);
  });

  it('provides reasonable token estimate', () => {
    const findings = [makeFinding({ category: 'quality', severity: 'error' })];
    const result = formatForAgent(makeSummary({ findings }), 'developer-reviewer');
    expect(result.estimatedTokens).toBeGreaterThan(0);
    // Rough check: ~4 chars per token
    expect(result.estimatedTokens).toBeLessThanOrEqual(result.agentFindings.length);
  });
});

// ---------------------------------------------------------------------------
// buildRound2Reference
// ---------------------------------------------------------------------------

describe('buildRound2Reference', () => {
  it('contains risk profile and Round 2+ header', () => {
    const ref = buildRound2Reference(makeSummary({ findings: [] }));
    expect(ref).toContain('Static Analysis Reference (Round 2+)');
    expect(ref).toContain('Full findings were provided in Round 1');
    expect(ref).toContain('--- Risk Profile ---');
  });

  it('includes error-severity findings', () => {
    const findings = [
      makeFinding({ severity: 'error', category: 'security', message: 'SQL injection' }),
      makeFinding({ severity: 'warning', category: 'quality', message: 'Unused var' }),
      makeFinding({ severity: 'info', category: 'style', message: 'Trailing space' }),
    ];
    const ref = buildRound2Reference(makeSummary({ findings }));
    expect(ref).toContain('Critical Findings (errors only)');
    expect(ref).toContain('SQL injection');
    expect(ref).not.toContain('Unused var');
    expect(ref).not.toContain('Trailing space');
  });

  it('does not include critical findings section when no errors', () => {
    const findings = [makeFinding({ severity: 'warning' })];
    const ref = buildRound2Reference(makeSummary({ findings }));
    expect(ref).not.toContain('Critical Findings');
  });
});

// ---------------------------------------------------------------------------
// Integration: formatForAgent per agent role
// ---------------------------------------------------------------------------

describe('integration: formatForAgent routes correctly per agent', () => {
  const mixedFindings: StaticAnalysisFinding[] = [
    makeFinding({ category: 'security', severity: 'error', file: 'auth.ts', message: 'SQL injection' }),
    makeFinding({ category: 'security', severity: 'info', file: 'auth.ts', line: 20, message: 'Low-risk header' }),
    makeFinding({ category: 'quality', severity: 'warning', file: 'utils.ts', message: 'Complex function' }),
    makeFinding({ category: 'quality', severity: 'info', file: 'utils.ts', line: 50, message: 'Style hint' }),
    makeFinding({ category: 'bug', severity: 'error', file: 'core.ts', message: 'Null deref' }),
    makeFinding({ category: 'style', severity: 'info', file: 'index.ts', message: 'Trailing whitespace' }),
    makeFinding({ category: 'complexity', severity: 'warning', file: 'logic.ts', message: 'High cyclomatic' }),
    makeFinding({ category: 'duplication', severity: 'warning', file: 'dup.ts', message: 'Code clone' }),
  ];
  const summary = makeSummary({ findings: mixedFindings });

  it('senior-architect sees security+complexity+duplication (primary, all sev)', () => {
    const result = formatForAgent(summary, 'senior-architect');
    expect(result.agentFindings).toContain('SQL injection');
    expect(result.agentFindings).toContain('Low-risk header'); // info from primary category
    expect(result.agentFindings).toContain('High cyclomatic');
    expect(result.agentFindings).toContain('Code clone');
    // Should NOT see quality/bug/style primary findings
    expect(result.agentFindings).not.toContain('Trailing whitespace');
  });

  it('developer-reviewer sees quality+style+bug (primary) + security+complexity+duplication (secondary, no info)', () => {
    const result = formatForAgent(summary, 'developer-reviewer');
    expect(result.agentFindings).toContain('Complex function');
    expect(result.agentFindings).toContain('Style hint'); // primary quality info
    expect(result.agentFindings).toContain('Null deref');
    expect(result.agentFindings).toContain('Trailing whitespace'); // primary style info
    expect(result.agentFindings).toContain('SQL injection'); // secondary security error
    expect(result.agentFindings).not.toContain('Low-risk header'); // secondary security info filtered out
  });

  it('business-analyst sees only security (secondary, no info)', () => {
    const result = formatForAgent(summary, 'business-analyst');
    expect(result.agentFindings).toContain('SQL injection');
    expect(result.agentFindings).not.toContain('Low-risk header');
    expect(result.agentFindings).not.toContain('Complex function');
    expect(result.agentFindings).not.toContain('Null deref');
  });

  it('sdet sees only bug (secondary, no info)', () => {
    const result = formatForAgent(summary, 'sdet');
    expect(result.agentFindings).toContain('Null deref');
    expect(result.agentFindings).not.toContain('SQL injection');
    expect(result.agentFindings).not.toContain('Complex function');
  });

  it('developer-author sees quality+complexity+bug (secondary, no info)', () => {
    const result = formatForAgent(summary, 'developer-author');
    expect(result.agentFindings).toContain('Complex function');
    expect(result.agentFindings).not.toContain('Style hint'); // quality info filtered (secondary)
    expect(result.agentFindings).toContain('Null deref');
    expect(result.agentFindings).toContain('High cyclomatic');
  });

  it('graceful degradation: undefined-like empty summary produces no findings section', () => {
    const emptySummary = makeSummary({ findings: [] });
    const result = formatForAgent(emptySummary, 'developer-reviewer');
    expect(result.agentFindings).toContain('No findings relevant');
    expect(result.findingsIncluded).toBe(0);
  });
});
