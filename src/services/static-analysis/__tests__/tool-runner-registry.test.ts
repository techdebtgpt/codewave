import { describe, expect, it } from 'vitest';
import { buildToolRunnerPlans } from '../tool-runner-registry';
import { StaticAnalysisConfig, ToolAvailability } from '../types';

function createConfig(overrides: Partial<StaticAnalysisConfig> = {}): StaticAnalysisConfig {
  return {
    enabled: true,
    autoInstall: false,
    autoInstallSystemDeps: false,
    excludedPaths: [],
    semgrep: {
      enabled: true,
      rules: ['auto'],
      timeout: 30_000,
    },
    qlty: {
      enabled: false,
      timeout: 30_000,
      smells: {
        enabled: true,
        timeout: 30_000,
        includeDuplication: true,
      },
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

    expect(semgrepPlan.id).toBe('semgrep');
    expect(semgrepPlan.source).toBe('semgrep');
    expect(semgrepPlan.runnable).toBe(true);
    expect(semgrepPlan.warnings).toEqual([]);
    expect(semgrepPlan.createRunner).not.toBeNull();
    expect(semgrepPlan.createRunner?.().name).toBe('semgrep');
  });

  it('does not run semgrep when semgrep is disabled in config', () => {
    const plans = buildToolRunnerPlans(
      createConfig({
        semgrep: {
          enabled: false,
          rules: ['auto'],
          timeout: 30_000,
        },
      }),
      createAvailability()
    );

    const semgrepPlan = plans[0];
    expect(semgrepPlan.runnable).toBe(false);
    expect(semgrepPlan.warnings).toEqual([]);
    expect(semgrepPlan.createRunner).toBeNull();
  });

  it('surfaces semgrep availability error when semgrep is enabled but unavailable', () => {
    const plans = buildToolRunnerPlans(
      createConfig(),
      createAvailability({
        semgrep: {
          available: false,
          executable: null,
          installedNow: false,
          error: 'semgrep failed to install',
        },
      })
    );

    const semgrepPlan = plans[0];
    expect(semgrepPlan.runnable).toBe(false);
    expect(semgrepPlan.warnings).toEqual(['semgrep failed to install']);
    expect(semgrepPlan.createRunner).toBeNull();
  });

  it('marks qlty check and qlty smells runnable when enabled and available', () => {
    const plans = buildToolRunnerPlans(
      createConfig({
        qlty: {
          enabled: true,
          timeout: 15_000,
          smells: {
            enabled: true,
            timeout: 11_000,
            includeDuplication: false,
          },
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

    const qltyCheckPlan = plans[1];
    const qltySmellsPlan = plans[2];

    expect(qltyCheckPlan.id).toBe('qlty-check');
    expect(qltyCheckPlan.source).toBe('qlty');
    expect(qltyCheckPlan.runnable).toBe(true);
    expect(qltyCheckPlan.warnings).toEqual([]);
    expect(qltyCheckPlan.createRunner).not.toBeNull();
    expect(qltyCheckPlan.createRunner?.().name).toBe('qlty');

    expect(qltySmellsPlan.id).toBe('qlty-smells');
    expect(qltySmellsPlan.source).toBe('qlty');
    expect(qltySmellsPlan.runnable).toBe(true);
    expect(qltySmellsPlan.warnings).toEqual([]);
    expect(qltySmellsPlan.createRunner).not.toBeNull();
    expect(qltySmellsPlan.createRunner?.().name).toBe('qlty');
  });

  it('does not run qlty smells when smells are disabled', () => {
    const plans = buildToolRunnerPlans(
      createConfig({
        qlty: {
          enabled: true,
          timeout: 30_000,
          smells: {
            enabled: false,
            timeout: 30_000,
            includeDuplication: true,
          },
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

    const qltyCheckPlan = plans[1];
    const qltySmellsPlan = plans[2];

    expect(qltyCheckPlan.runnable).toBe(true);
    expect(qltySmellsPlan.runnable).toBe(false);
    expect(qltySmellsPlan.createRunner).toBeNull();
  });

  it('surfaces qlty availability error once when qlty is enabled but unavailable', () => {
    const plans = buildToolRunnerPlans(
      createConfig({
        qlty: {
          enabled: true,
          timeout: 15_000,
          smells: {
            enabled: true,
            timeout: 15_000,
            includeDuplication: true,
          },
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

    const qltyCheckPlan = plans[1];
    const qltySmellsPlan = plans[2];

    expect(qltyCheckPlan.runnable).toBe(false);
    expect(qltyCheckPlan.createRunner).toBeNull();
    expect(qltyCheckPlan.warnings).toEqual(['qlty failed to install']);

    expect(qltySmellsPlan.runnable).toBe(false);
    expect(qltySmellsPlan.createRunner).toBeNull();
    expect(qltySmellsPlan.warnings).toEqual([]);
  });

  it('keeps plan order semgrep then qlty-check then qlty-smells', () => {
    const plans = buildToolRunnerPlans(createConfig(), createAvailability());
    expect(plans.map((plan) => plan.id)).toEqual(['semgrep', 'qlty-check', 'qlty-smells']);
  });
});
