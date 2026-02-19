import { QltyRunner } from './qlty-runner';
import { QltySmellsRunner } from './qlty-smells-runner';
import { SemgrepRunner } from './semgrep-runner';
import {
  FindingSource,
  IToolRunner,
  StaticAnalysisConfig,
  ToolAvailability,
} from './types';

export type ToolRunnerPlanId = 'semgrep' | 'qlty-check' | 'qlty-smells';

export interface ToolRunnerPlan {
  id: ToolRunnerPlanId;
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
  const qltyCheckPlan = buildQltyCheckPlan(config, availability);
  const qltySmellsPlan = buildQltySmellsPlan(config, availability);
  return [semgrepPlan, qltyCheckPlan, qltySmellsPlan];
}

function buildSemgrepPlan(
  config: StaticAnalysisConfig,
  availability: ToolAvailability
): ToolRunnerPlan {
  const executable = availability.semgrep.executable;
  const runnable = Boolean(config.semgrep.enabled && availability.semgrep.available && executable);
  const warnings: string[] = [];

  if (config.semgrep.enabled && !availability.semgrep.available && availability.semgrep.error) {
    warnings.push(availability.semgrep.error);
  }

  return {
    id: 'semgrep',
    source: 'semgrep',
    runnable,
    timeoutMs: config.semgrep.timeout,
    warnings,
    createRunner:
      runnable && executable ? () => new SemgrepRunner(executable, config.semgrep.rules) : null,
  };
}

function buildQltyCheckPlan(
  config: StaticAnalysisConfig,
  availability: ToolAvailability
): ToolRunnerPlan {
  const executable = availability.qlty.executable;
  const runnable = Boolean(config.qlty.enabled && availability.qlty.available && executable);
  const warnings: string[] = [];

  if (config.qlty.enabled && !availability.qlty.available && availability.qlty.error) {
    warnings.push(availability.qlty.error);
  }

  return {
    id: 'qlty-check',
    source: 'qlty',
    runnable,
    timeoutMs: config.qlty.timeout,
    warnings,
    createRunner: runnable && executable ? () => new QltyRunner(executable) : null,
  };
}

function buildQltySmellsPlan(
  config: StaticAnalysisConfig,
  availability: ToolAvailability
): ToolRunnerPlan {
  const executable = availability.qlty.executable;
  const runnable = Boolean(
    config.qlty.enabled && config.qlty.smells.enabled && availability.qlty.available && executable
  );

  return {
    id: 'qlty-smells',
    source: 'qlty',
    runnable,
    timeoutMs: config.qlty.smells.timeout,
    warnings: [],
    createRunner:
      runnable && executable
        ? () => new QltySmellsRunner(executable, { includeDuplication: config.qlty.smells.includeDuplication })
        : null,
  };
}
