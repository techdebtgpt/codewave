import { spawnSync } from 'child_process';
import { createHash } from 'crypto';

/**
 * Get diff from git for a specific commit hash
 */
export function getCommitDiff(commitHash: string, repoPath: string = '.'): string {
  try {
    const result = spawnSync('git', ['show', commitHash], {
      cwd: repoPath,
      encoding: 'utf-8',
      maxBuffer: 10 * 1024 * 1024, // 10MB buffer
    });

    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      console.error(`Failed to get diff for commit ${commitHash}: ${result.stderr}`);
      return '';
    }

    return result.stdout;
  } catch (error) {
    console.error(`Failed to get diff for commit ${commitHash}:`, error);
    return '';
  }
}

/**
 * Get diff from current staged changes
 */
export function getDiffFromStaged(repoPath: string = '.'): string {
  const result = spawnSync('git', ['diff', '--cached'], {
    cwd: repoPath,
    encoding: 'utf-8',
    maxBuffer: 10 * 1024 * 1024,
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Git command failed: ${result.stderr}`);
  }

  if (!result.stdout || result.stdout.trim().length === 0) {
    throw new Error('No staged changes found. Use "git add" to stage your changes first.');
  }

  return result.stdout;
}

/**
 * Get diff from current working directory changes (staged + unstaged)
 */
export function getDiffFromCurrent(repoPath: string = '.'): string {
  const result = spawnSync('git', ['diff', 'HEAD'], {
    cwd: repoPath,
    encoding: 'utf-8',
    maxBuffer: 10 * 1024 * 1024,
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Git command failed: ${result.stderr}`);
  }

  if (!result.stdout || result.stdout.trim().length === 0) {
    throw new Error('No changes found in working directory.');
  }

  return result.stdout;
}

/**
 * Extract files changed from diff content
 */
export function extractFilesFromDiff(diff: string): string[] {
  const files: string[] = [];
  const lines = diff.split('\n');

  for (const line of lines) {
    if (!line.startsWith('diff --git ')) {
      continue;
    }

    // Git C-quotes paths with special characters or spaces:
    // diff --git "a/old name.ts" "b/new name.ts"
    const quotedMatch = line.match(
      /^diff --git "a\/(?:[^"\\]|\\.)*" "b\/((?:[^"\\]|\\.)+)"$/
    );
    if (quotedMatch) {
      files.push(unquoteGitPath(quotedMatch[1]));
      continue;
    }

    // Standard format — capture the b/ (new/renamed) path:
    // diff --git a/old.ts b/new.ts
    const unquotedMatch = line.match(/^diff --git a\/.+? b\/(.+)$/);
    if (unquotedMatch) {
      files.push(unquotedMatch[1]);
    }
  }

  return files;
}

/**
 * Decode git C-style path escaping: consecutive octal byte sequences
 * (\303\251) for non-ASCII characters and simple escapes (\\, \n, \t, \").
 * Input is the raw content inside the surrounding quotes (quotes already stripped).
 */
function unquoteGitPath(escaped: string): string {
  let result = '';
  const pendingBytes: number[] = [];
  let i = 0;

  const flushBytes = () => {
    if (pendingBytes.length > 0) {
      result += Buffer.from(pendingBytes).toString('utf8');
      pendingBytes.length = 0;
    }
  };

  while (i < escaped.length) {
    if (escaped[i] !== '\\' || i + 1 >= escaped.length) {
      flushBytes();
      result += escaped[i];
      i++;
      continue;
    }

    const next = escaped[i + 1];
    if (
      /^[0-7]$/.test(next) &&
      i + 3 < escaped.length &&
      /^[0-7]{2}$/.test(escaped.slice(i + 2, i + 4))
    ) {
      pendingBytes.push(parseInt(escaped.slice(i + 1, i + 4), 8));
      i += 4;
      continue;
    }

    flushBytes();
    const escMap: Record<string, string> = { '\\': '\\', n: '\n', t: '\t', r: '\r', '"': '"' };
    result += escMap[next] ?? next;
    i += 2;
  }

  flushBytes();
  return result;
}

/**
 * Extract commit hash from diff content
 */
export function extractCommitHash(diff: string): string | null {
  // Try to find commit hash in diff header (git diff output)
  const commitMatch = diff.match(/^commit ([a-f0-9]{40})/m);
  if (commitMatch) {
    return commitMatch[1].substring(0, 8); // Use short hash
  }

  // Try to find in "From" line (git format-patch)
  const fromMatch = diff.match(/^From ([a-f0-9]{40})/m);
  if (fromMatch) {
    return fromMatch[1].substring(0, 8);
  }

  return null;
}

/**
 * Generate commit hash from diff content if not found
 */
export function generateDiffHash(diff: string): string {
  return createHash('sha256').update(diff).digest('hex').substring(0, 8);
}
