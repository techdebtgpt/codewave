import fs from 'fs';
import path from 'path';
import { LoggerService } from '../../common/logger';
import { FileScopeResult } from './types';

const STATIC_ANALYSIS_LOG_CATEGORY = 'static-analysis';
const picomatch = require('picomatch') as (
  pattern: string,
  options?: { dot?: boolean }
) => (input: string) => boolean;

export class FileScopeResolver {
  static resolve(filesChanged: string[], repoPath: string, excludedPaths: string[]): FileScopeResult {
    const scanFiles: string[] = [];
    const skippedMissing: string[] = [];
    const skippedExcluded: string[] = [];
    const skippedUnsupported: string[] = [];
    const seen = new Set<string>();
    const repoRoot = path.resolve(repoPath);
    const excludeMatchers = FileScopeResolver.createExcludeMatchers(excludedPaths);

    for (const rawFilePath of filesChanged) {
      const normalized = FileScopeResolver.normalizeToRepoRelativePath(rawFilePath, repoRoot);
      if (!normalized) {
        if (typeof rawFilePath === 'string' && rawFilePath.trim().length > 0) {
          skippedUnsupported.push(rawFilePath);
        }
        continue;
      }

      if (seen.has(normalized)) {
        continue;
      }
      seen.add(normalized);

      if (FileScopeResolver.isExcluded(normalized, excludeMatchers)) {
        skippedExcluded.push(normalized);
        continue;
      }

      const absolutePath = path.resolve(repoRoot, normalized);
      if (!FileScopeResolver.fileExists(absolutePath)) {
        skippedMissing.push(normalized);
        LoggerService.warn(`Skipping missing file from static analysis scope: ${normalized}`, {
          category: STATIC_ANALYSIS_LOG_CATEGORY,
        });
        continue;
      }

      scanFiles.push(normalized);
    }

    return {
      scanFiles,
      skippedMissing,
      skippedExcluded,
      skippedUnsupported,
    };
  }

  private static normalizeToRepoRelativePath(filePath: string, repoRoot: string): string | null {
    if (typeof filePath !== 'string') {
      return null;
    }

    const trimmed = filePath.trim();
    if (!trimmed) {
      return null;
    }

    const absolutePath = path.isAbsolute(trimmed)
      ? path.resolve(trimmed)
      : path.resolve(repoRoot, trimmed);
    const relativeToRepo = path.relative(repoRoot, absolutePath);
    if (!relativeToRepo || relativeToRepo === '.' || relativeToRepo.startsWith('..')) {
      return null;
    }

    return relativeToRepo.split(path.sep).join('/');
  }

  private static fileExists(filePath: string): boolean {
    try {
      return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
    } catch {
      return false;
    }
  }

  private static createExcludeMatchers(excludedPaths: string[]): Array<(input: string) => boolean> {
    if (!excludedPaths || excludedPaths.length === 0) {
      return [];
    }

    return excludedPaths
      .map((pattern) => pattern.trim().replace(/\\/g, '/'))
      .filter(Boolean)
      .map((normalizedPattern) => picomatch(normalizedPattern, { dot: true }));
  }

  private static isExcluded(filePath: string, matchers: Array<(input: string) => boolean>): boolean {
    if (matchers.length === 0) {
      return false;
    }

    return matchers.some((matches) => matches(filePath));
  }
}
