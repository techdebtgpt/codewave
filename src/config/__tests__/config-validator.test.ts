import { describe, expect, it } from 'vitest';
import { AppConfig } from '../config.interface';
import { DEFAULT_CONFIG } from '../default-config';
import { ConfigValidationError, validateConfig } from '../config-validator';

function createConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const base = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as AppConfig;
  return {
    ...base,
    ...overrides,
  };
}

function expectValidationError(config: AppConfig): ConfigValidationError {
  try {
    validateConfig(config);
    throw new Error('Expected validateConfig to throw');
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigValidationError);
    return error as ConfigValidationError;
  }
}

describe('validateConfig (staticAnalysis)', () => {
  it('passes valid configuration', () => {
    const config = createConfig();
    expect(() => validateConfig(config)).not.toThrow();
  });

  it('rejects invalid minSeverity', () => {
    const config = createConfig();
    if (config.staticAnalysis) {
      (config.staticAnalysis as any).minSeverity = 'critical';
    }

    const error = expectValidationError(config);
    expect(error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'staticAnalysis.minSeverity',
          code: 'invalid_enum',
        }),
      ])
    );
  });

  it('rejects invalid timeout values', () => {
    const config = createConfig();
    if (config.staticAnalysis) {
      (config.staticAnalysis.semgrep as any).timeout = 0;
      (config.staticAnalysis.qlty as any).timeout = 10.5;
      (config.staticAnalysis.qlty.smells as any).timeout = -1;
    }

    const error = expectValidationError(config);
    expect(error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'staticAnalysis.semgrep.timeout',
        }),
        expect.objectContaining({
          path: 'staticAnalysis.qlty.timeout',
        }),
        expect.objectContaining({
          path: 'staticAnalysis.qlty.smells.timeout',
        }),
      ])
    );
  });

  it('rejects invalid qlty.smells boolean flags', () => {
    const config = createConfig();
    if (config.staticAnalysis) {
      (config.staticAnalysis.qlty.smells as any).enabled = 'yes';
      (config.staticAnalysis.qlty.smells as any).includeDuplication = 1;
    }

    const error = expectValidationError(config);
    expect(error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'staticAnalysis.qlty.smells.enabled',
          code: 'invalid_type',
        }),
        expect.objectContaining({
          path: 'staticAnalysis.qlty.smells.includeDuplication',
          code: 'invalid_type',
        }),
      ])
    );
  });

  it('rejects invalid autoInstallSystemDeps flag type', () => {
    const config = createConfig();
    if (config.staticAnalysis) {
      (config.staticAnalysis as any).autoInstallSystemDeps = 'yes';
    }

    const error = expectValidationError(config);
    expect(error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'staticAnalysis.autoInstallSystemDeps',
          code: 'invalid_type',
        }),
      ])
    );
  });

  it('rejects empty semgrep.rules when semgrep is enabled', () => {
    const config = createConfig();
    if (config.staticAnalysis) {
      config.staticAnalysis.semgrep.enabled = true;
      config.staticAnalysis.semgrep.rules = [];
    }

    const error = expectValidationError(config);
    expect(error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'staticAnalysis.semgrep.rules',
          code: 'required_non_empty_array',
        }),
      ])
    );
  });

  it('rejects invalid maxFindings values', () => {
    const config = createConfig();
    if (config.staticAnalysis) {
      (config.staticAnalysis as any).maxFindings = 5001;
    }
    const tooHighError = expectValidationError(config);
    expect(tooHighError.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'staticAnalysis.maxFindings',
          code: 'invalid_range',
        }),
      ])
    );

    const secondConfig = createConfig();
    if (secondConfig.staticAnalysis) {
      (secondConfig.staticAnalysis as any).maxFindings = 1.2;
    }
    const nonIntegerError = expectValidationError(secondConfig);
    expect(nonIntegerError.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'staticAnalysis.maxFindings',
          code: 'invalid_integer',
        }),
      ])
    );
  });

  it('collects multiple validation issues in one error', () => {
    const config = createConfig();
    if (config.staticAnalysis) {
      (config.staticAnalysis as any).minSeverity = 'critical';
      (config.staticAnalysis.semgrep as any).timeout = -5;
      config.staticAnalysis.semgrep.rules = [''];
    }

    const error = expectValidationError(config);
    expect(error.issues.length).toBeGreaterThanOrEqual(3);
    expect(error.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        'staticAnalysis.minSeverity',
        'staticAnalysis.semgrep.timeout',
        'staticAnalysis.semgrep.rules[0]',
      ])
    );
  });
});
