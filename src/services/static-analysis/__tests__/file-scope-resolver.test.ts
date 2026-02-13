import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LoggerService } from '../../../common/logger';
import { SilentTransport } from '../../../common/logger/transports/silent.transport';
import { FileScopeResolver } from '../file-scope-resolver';

describe('FileScopeResolver', () => {
  let repoRoot: string;

  beforeEach(() => {
    repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'file-scope-resolver-'));

    fs.mkdirSync(path.join(repoRoot, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repoRoot, 'test'), { recursive: true });
    fs.mkdirSync(path.join(repoRoot, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(repoRoot, 'src', '__tests__'), { recursive: true });
    fs.mkdirSync(path.join(repoRoot, 'node_modules', 'pkg'), { recursive: true });

    fs.writeFileSync(path.join(repoRoot, 'src', 'app.ts'), 'export const ok = true;\n');
    fs.writeFileSync(path.join(repoRoot, 'src', 'gen.generated.ts'), 'export const gen = true;\n');
    fs.writeFileSync(path.join(repoRoot, 'src', 'app.test.ts'), 'test("x", () => {});\n');
    fs.writeFileSync(path.join(repoRoot, 'src', 'app.spec.js'), 'describe("x", () => {});\n');
    fs.writeFileSync(path.join(repoRoot, 'src', '__tests__', 'resolver.py'), 'def test_x():\n  pass\n');
    fs.writeFileSync(path.join(repoRoot, 'test', 'integration_test.go'), 'package test\n');
    fs.writeFileSync(path.join(repoRoot, 'tests', 'suite_test.rb'), 'puts :ok\n');
    fs.writeFileSync(path.join(repoRoot, 'node_modules', 'pkg', 'index.js'), 'module.exports = {};\n');

    LoggerService.setTransport(new SilentTransport());
  });

  afterEach(() => {
    LoggerService.resetForTests();
    fs.rmSync(repoRoot, { recursive: true, force: true });
  });

  it('returns existing repo-relative files in scanFiles', () => {
    const result = FileScopeResolver.resolve(['src/app.ts'], repoRoot, []);
    expect(result.scanFiles).toEqual(['src/app.ts']);
    expect(result.skippedMissing).toEqual([]);
    expect(result.skippedExcluded).toEqual([]);
    expect(result.skippedUnsupported).toEqual([]);
  });

  it('deduplicates paths and normalizes absolute/relative input', () => {
    const absolutePath = path.join(repoRoot, 'src', 'app.ts');
    const result = FileScopeResolver.resolve(['src/app.ts', './src/app.ts', absolutePath], repoRoot, []);

    expect(result.scanFiles).toEqual(['src/app.ts']);
    expect(result.skippedMissing).toEqual([]);
    expect(result.skippedExcluded).toEqual([]);
  });

  it('tracks missing files without failing the whole resolution', () => {
    const result = FileScopeResolver.resolve(['src/app.ts', 'src/missing.ts'], repoRoot, []);
    expect(result.scanFiles).toEqual(['src/app.ts']);
    expect(result.skippedMissing).toEqual(['src/missing.ts']);
  });

  it('applies exclude patterns and reports skippedExcluded', () => {
    const result = FileScopeResolver.resolve(
      ['src/app.ts', 'src/gen.generated.ts', 'node_modules/pkg/index.js'],
      repoRoot,
      ['node_modules/**', '**/*.generated.ts']
    );

    expect(result.scanFiles).toEqual(['src/app.ts']);
    expect(result.skippedExcluded).toContain('src/gen.generated.ts');
    expect(result.skippedExcluded).toContain('node_modules/pkg/index.js');
    expect(result.skippedMissing).toEqual([]);
  });

  it('excludes test files and test directories across languages', () => {
    const result = FileScopeResolver.resolve(
      [
        'src/app.ts',
        'src/app.test.ts',
        'src/app.spec.js',
        'src/__tests__/resolver.py',
        'test/integration_test.go',
        'tests/suite_test.rb',
      ],
      repoRoot,
      [
        '**/__tests__/**',
        '**/test/**',
        '**/tests/**',
        '**/*.test.*',
        '**/*.spec.*',
        '**/*_test.*',
        '**/*_spec.*',
      ]
    );

    expect(result.scanFiles).toEqual(['src/app.ts']);
    expect(result.skippedExcluded).toContain('src/app.test.ts');
    expect(result.skippedExcluded).toContain('src/app.spec.js');
    expect(result.skippedExcluded).toContain('src/__tests__/resolver.py');
    expect(result.skippedExcluded).toContain('test/integration_test.go');
    expect(result.skippedExcluded).toContain('tests/suite_test.rb');
  });

  it('marks out-of-repo paths as unsupported', () => {
    const outsideAbsolute = path.resolve(repoRoot, '..', 'outside.ts');
    const result = FileScopeResolver.resolve(['../outside.ts', outsideAbsolute], repoRoot, []);

    expect(result.scanFiles).toEqual([]);
    expect(result.skippedUnsupported).toEqual(['../outside.ts', outsideAbsolute]);
  });

  it('returns empty arrays for empty input', () => {
    const result = FileScopeResolver.resolve([], repoRoot, ['node_modules/**']);
    expect(result.scanFiles).toEqual([]);
    expect(result.skippedMissing).toEqual([]);
    expect(result.skippedExcluded).toEqual([]);
    expect(result.skippedUnsupported).toEqual([]);
  });
});
