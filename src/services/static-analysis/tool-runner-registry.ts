import { SemgrepRunner } from './semgrep-runner';
import {
  FindingSource,
  IToolRunner,
  StaticAnalysisConfig,
  ToolAvailability,
} from './types';

export interface ToolRunnerPlan {
  source: FindingSource;
  runnable: boolean;
  timeoutMs: number;
  warnings: string[];
  createRunner: (() => IToolRunner) | null;
}

export function buildToolRunnerPlans(
  config: StaticAnalysisConfig,
  availability: ToolAvailability
): ToolRunnerPlan[] {
  const semgrepPlan = buildSemgrepPlan(config, availability);
  const qltyPlan = buildQltyPlan(config, availability);
  return [semgrepPlan, qltyPlan];
}

function buildSemgrepPlan(
  config: StaticAnalysisConfig,
  availability: ToolAvailability
): ToolRunnerPlan {
  const runnable = Boolean(
    config.semgrep.enabled && availability.semgrep.available && availability.semgrep.executable
  );
  const warnings: string[] = [];

  if (config.semgrep.enabled && !availability.semgrep.available) {
    warnings.push(availability.semgrep.error || 'Semgrep is not available; semgrep scan skipped.');
  }

  return {
    source: 'semgrep',
    runnable,
    timeoutMs: config.semgrep.timeout,
    warnings,
    createRunner:
      runnable && availability.semgrep.executable
        ? () => new SemgrepRunner(availability.semgrep.executable!, config.semgrep.rules)
        : null,
  };
}

function buildQltyPlan(
  config: StaticAnalysisConfig,
  availability: ToolAvailability
): ToolRunnerPlan {
  const warnings: string[] = [];

  // Qlty runner is intentionally not wired yet in this phase.
  if (config.qlty.enabled && availability.qlty.available) {
    warnings.push('Qlty runner is not implemented yet; qlty scan skipped.');
  }

  return {
    source: 'qlty',
    runnable: false,
    timeoutMs: config.qlty.timeout,
    warnings,
    createRunner: null,
  };
}
