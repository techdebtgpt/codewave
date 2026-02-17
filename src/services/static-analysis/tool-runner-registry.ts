import { SemgrepRunner } from './semgrep-runner';
import { QltyRunner } from './qlty-runner';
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
  const runnable = Boolean(
    config.qlty.enabled && availability.qlty.available && availability.qlty.executable
  );
  const warnings: string[] = [];

  if (config.qlty.enabled && !availability.qlty.available && availability.qlty.error) {
    warnings.push(availability.qlty.error);
  }

  return {
    source: 'qlty',
    runnable,
    timeoutMs: config.qlty.timeout,
    warnings,
    createRunner:
      runnable && availability.qlty.executable
        ? () => new QltyRunner(availability.qlty.executable!)
        : null,
  };
}
