import { describe, expect, it } from 'vitest';
import { formatRawOutputForArtifact } from '../shared.utils';

describe('formatRawOutputForArtifact', () => {
  it('parses JSON stdout into a structured object', () => {
    const formatted = formatRawOutputForArtifact({
      stdout: '{"version":"1.0.0","results":[{"id":"x"}]}',
      stderr: 'warning line',
      exitCode: 0,
      timedOut: false,
    });

    expect(formatted.stdout.format).toBe('json');
    expect(formatted.stdout.value).toEqual({
      version: '1.0.0',
      results: [{ id: 'x' }],
    });
    expect(formatted.stderr.format).toBe('text');
    expect(formatted.stderr.value).toBe('warning line');
    expect(formatted.stderr.lines).toEqual(['warning line']);
  });

  it('parses JSON payloads even when stdout has surrounding whitespace', () => {
    const formatted = formatRawOutputForArtifact({
      stdout: '\n  {"runs":[{"results":[{"ruleId":"x"}]}]}  \n',
      stderr: '',
      exitCode: 1,
      timedOut: false,
    });

    expect(formatted.stdout.format).toBe('json');
    expect(formatted.stdout.value).toEqual({
      runs: [{ results: [{ ruleId: 'x' }] }],
    });
    expect(formatted.exitCode).toBe(1);
    expect(formatted.timedOut).toBe(false);
  });

  it('extracts JSON from mixed output with leading text', () => {
    const formatted = formatRawOutputForArtifact({
      stdout: 'note: tool warning before payload\n{"results":[{"id":"x"}]}',
      stderr: '',
      exitCode: 0,
      timedOut: false,
    });

    expect(formatted.stdout.format).toBe('json');
    expect(formatted.stdout.value).toEqual({
      results: [{ id: 'x' }],
    });
  });

  it('keeps non-JSON stdout as text', () => {
    const formatted = formatRawOutputForArtifact({
      stdout: 'plain text output',
      stderr: '{"message":"structured stderr"}',
      exitCode: null,
      timedOut: true,
    });

    expect(formatted.stdout.format).toBe('text');
    expect(formatted.stdout.value).toBe('plain text output');
    expect(formatted.stdout.lines).toEqual(['plain text output']);
    expect(formatted.stderr.format).toBe('json');
    expect(formatted.stderr.value).toEqual({ message: 'structured stderr' });
  });
});
