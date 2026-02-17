import { describe, expect, it } from 'vitest';
import { buildToolRunnerPlans } from '../tool-runner-registry';
import { StaticAnalysisConfig, ToolAvailability } from '../types';

function createConfig(overrides: Partial<StaticAnalysisConfig> = {}): StaticAnalysisConfig {
  return {
    enabled: true,
    autoInstall: false,
    excludedPaths: [],
    semgrep: {
      enabled: true,
      rules: ['auto'],
      timeout: 30_000,
    },
    qlty: {
      enabled: false,
      timeout: 30_000,
    },
    maxFindings: 500,
    minSeverity: 'warning',
    ...overrides,
  };
}

function createAvailability(overrides: Partial<ToolAvailability> = {}): ToolAvailability {
  return {
    semgrep: {
      available: true,
      executable: '/usr/bin/semgrep',
      installedNow: false,
    },
    qlty: {
      available: false,
      executable: null,
      installedNow: false,
    },
    ...overrides,
  };
}

describe('buildToolRunnerPlans', () => {
  it('marks semgrep runnable when enabled and available', () => {
    const plans = buildToolRunnerPlans(createConfig(), createAvailability());
    const semgrepPlan = plans[0];

    expect(semgrepPlan.source).toBe('semgrep');
    expect(semgrepPlan.runnable).toBe(true);
    expect(semgrepPlan.warnings).toEqual([]);
    expect(semgrepPlan.createRunner).not.toBeNull();
    expect(semgrepPlan.createRunner?.().name).toBe('semgrep');
  });

  it('returns unchanged semgrep unavailable warning when semgrep is enabled but missing', () => {
    const plans = buildToolRunnerPlans(
      createConfig(),
      createAvailability({
        semgrep: {
          available: false,
          executable: null,
          installedNow: false,
        },
      })
    );
    const semgrepPlan = plans[0];

    expect(semgrepPlan.runnable).toBe(false);
    expect(semgrepPlan.createRunner).toBeNull();
    expect(semgrepPlan.warnings).toEqual(['Semgrep is not available; semgrep scan skipped.']);
  });

  it('marks qlty runnable when qlty is enabled and available', () => {
    const plans = buildToolRunnerPlans(
      createConfig({
        qlty: {
          enabled: true,
          timeout: 15_000,
        },
      }),
      createAvailability({
        qlty: {
          available: true,
          executable: '/usr/bin/qlty',
          installedNow: false,
        },
      })
    );
    const qltyPlan = plans[1];

    expect(qltyPlan.source).toBe('qlty');
    expect(qltyPlan.runnable).toBe(true);
    expect(qltyPlan.warnings).toEqual([]);
    expect(qltyPlan.createRunner).not.toBeNull();
    expect(qltyPlan.createRunner?.().name).toBe('qlty');
  });

  it('does not warn about qlty when qlty is enabled but unavailable', () => {
    const plans = buildToolRunnerPlans(
      createConfig({
        qlty: {
          enabled: true,
          timeout: 15_000,
        },
      }),
      createAvailability({
        qlty: {
          available: false,
          executable: null,
          installedNow: false,
        },
      })
    );
    const qltyPlan = plans[1];

    expect(qltyPlan.runnable).toBe(false);
    expect(qltyPlan.warnings).toEqual([]);
  });

  it('surfaces qlty availability error when qlty is enabled but unavailable with explicit error', () => {
    const plans = buildToolRunnerPlans(
      createConfig({
        qlty: {
          enabled: true,
          timeout: 15_000,
        },
      }),
      createAvailability({
        qlty: {
          available: false,
          executable: null,
          installedNow: false,
          error: 'qlty failed to install',
        },
      })
    );
    const qltyPlan = plans[1];

    expect(qltyPlan.runnable).toBe(false);
    expect(qltyPlan.createRunner).toBeNull();
    expect(qltyPlan.warnings).toEqual(['qlty failed to install']);
  });

  it('keeps plan order semgrep then qlty', () => {
    const plans = buildToolRunnerPlans(createConfig(), createAvailability());
    expect(plans.map((plan) => plan.source)).toEqual(['semgrep', 'qlty']);
  });
});
