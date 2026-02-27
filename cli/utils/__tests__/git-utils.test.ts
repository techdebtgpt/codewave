import { describe, expect, it } from 'vitest';
import { extractFilesFromDiff } from '../git-utils';

describe('extractFilesFromDiff', () => {
  it('captures the b/ path for renamed files', () => {
    const diff = `diff --git a/src/old-name.ts b/src/new-name.ts`;
    expect(extractFilesFromDiff(diff)).toEqual(['src/new-name.ts']);
  });

  it('parses quoted git paths with spaces', () => {
    const diff = `diff --git "a/src/old name.ts" "b/src/new name.ts"`;
    expect(extractFilesFromDiff(diff)).toEqual(['src/new name.ts']);
  });

  it('parses quoted git paths with escaped quotes', () => {
    const diff = String.raw`diff --git "a/src/old\"name.ts" "b/src/new\"name.ts"`;
    expect(extractFilesFromDiff(diff)).toEqual(['src/new"name.ts']);
  });

  it('decodes C-escaped UTF-8 octal sequences in quoted paths', () => {
    const diff = String.raw`diff --git "a/src/old\303\251.ts" "b/src/new\303\251.ts"`;
    expect(extractFilesFromDiff(diff)).toEqual(['src/newé.ts']);
  });
});
