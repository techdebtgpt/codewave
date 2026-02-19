import fs from 'fs';
import path from 'path';
import { LoggerService } from '../../common/logger';
import { SpawnResult } from './spawn-helper';

const STATIC_ANALYSIS_LOG_CATEGORY = 'static-analysis';

/**
 * Returns true when qlty's output indicates the project is not yet initialized
 * and needs `qlty init` to be run before proceeding.
 */
export function requiresQltyInit(rawOutput: SpawnResult): boolean {
  const combined = `${rawOutput.stdout}\n${rawOutput.stderr}`.toLowerCase();
  const hasInitHint =
    combined.includes('not initialized') ||
    combined.includes('initialize') ||
    combined.includes('must run') ||
    combined.includes('must be set up') ||
    combined.includes('set up in this repository') ||
    combined.includes('no qlty config file found') ||
    combined.includes('try running');

  return (
    (combined.includes('qlty init') || combined.includes('try: qlty init')) && hasInitHint
  );
}

/**
 * Returns true when `qlty init` has completed successfully, either by exit
 * code 0 or by the presence of a qlty config file on disk (qlty init
 * sometimes exits non-zero even after writing the config).
 */
export function qltyInitCompleted(repoPath: string, initOutput: SpawnResult): boolean {
  if (initOutput.exitCode === 0) {
    return true;
  }

  const configCandidates = [
    path.join(repoPath, '.qlty', 'qlty.toml'),
    path.join(repoPath, 'qlty.toml'),
  ];
  const configExists = configCandidates.some((candidate) => fs.existsSync(candidate));
  if (configExists) {
    LoggerService.warn(
      'Qlty init returned non-zero but config file exists; continuing as initialized.',
      {
        category: STATIC_ANALYSIS_LOG_CATEGORY,
        data: { exitCode: initOutput.exitCode },
      }
    );
    return true;
  }

  return false;
}
