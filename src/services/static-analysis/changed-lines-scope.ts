import path from 'path';

export interface ChangedLineRange {
  start: number;
  end: number;
}

export interface ChangedLineParseResult {
  rangesByFile: Map<string, ChangedLineRange[]>;
  parseable: boolean;
}

export function parseChangedLineRangesFromUnifiedDiff(diff: string): ChangedLineParseResult {
  if (typeof diff !== 'string' || !diff.trim()) {
    return {
      rangesByFile: new Map(),
      parseable: false,
    };
  }

  const lines = diff.split(/\r?\n/);
  const lineNumbersByFile = new Map<string, number[]>();

  let hasDiffMarkers = false;
  let currentFile: string | null = null;
  let currentNewLine: number | null = null;

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      hasDiffMarkers = true;
      currentNewLine = null;

      // Git C-quotes paths with special characters or spaces:
      // diff --git "a/old name.ts" "b/new name.ts"
      const quotedMatch = line.match(
        /^diff --git "a\/(?:[^"\\]|\\.)*" "b\/((?:[^"\\]|\\.)+)"$/
      );
      if (quotedMatch) {
        currentFile = unquoteGitPath(quotedMatch[1]);
        continue;
      }

      // Standard: diff --git a/old.ts b/new.ts
      const match = line.match(/^diff --git a\/.+? b\/(.+)$/);
      if (!match) {
        currentFile = null;
        continue;
      }

      currentFile = normalizeDiffPath(match[1]);
      continue;
    }

    if (line.startsWith('+++ ')) {
      const plusPath = line.slice(4).trim();
      if (plusPath === '/dev/null') {
        currentFile = null;
        continue;
      }

      const normalized = normalizeDiffPath(plusPath);
      if (normalized) {
        currentFile = normalized;
      }
      continue;
    }

    const hunkMatch = line.match(/^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
    if (hunkMatch) {
      hasDiffMarkers = true;
      currentNewLine = Number.parseInt(hunkMatch[1], 10);
      continue;
    }

    if (!currentFile || currentNewLine === null) {
      continue;
    }

    if (line.startsWith('+') && !line.startsWith('+++')) {
      if (currentNewLine > 0) {
        const fileNumbers = lineNumbersByFile.get(currentFile) || [];
        fileNumbers.push(currentNewLine);
        lineNumbersByFile.set(currentFile, fileNumbers);
      }
      currentNewLine += 1;
      continue;
    }

    if (line.startsWith('-') && !line.startsWith('---')) {
      continue;
    }

    if (line.startsWith(' ')) {
      currentNewLine += 1;
      continue;
    }

    if (line.startsWith('\\ No newline at end of file')) {
      continue;
    }
  }

  const rangesByFile = new Map<string, ChangedLineRange[]>();
  for (const [file, lineNumbers] of lineNumbersByFile.entries()) {
    const ranges = compressLineNumbers(lineNumbers);
    if (ranges.length > 0) {
      rangesByFile.set(file, ranges);
    }
  }

  return {
    rangesByFile,
    parseable: hasDiffMarkers,
  };
}

export function findingMatchesChangedLines(
  filePath: string,
  line: number,
  rangesByFile: Map<string, ChangedLineRange[]>,
  repoPath: string
): boolean {
  if (!Number.isInteger(line) || line <= 0) {
    return false;
  }

  const normalizedFile = normalizePathToRepoRelative(filePath, repoPath);
  if (!normalizedFile) {
    return false;
  }

  const ranges = rangesByFile.get(normalizedFile);
  if (!ranges || ranges.length === 0) {
    return false;
  }

  return ranges.some((range) => line >= range.start && line <= range.end);
}

export function normalizePathToRepoRelative(filePath: string, repoPath: string): string | null {
  if (typeof filePath !== 'string') {
    return null;
  }

  let normalizedInput = filePath.trim();
  if (!normalizedInput) {
    return null;
  }

  if (normalizedInput.startsWith('file://')) {
    try {
      const url = new URL(normalizedInput);
      normalizedInput = decodeURIComponent(url.pathname);
      if (process.platform === 'win32') {
        normalizedInput = normalizedInput.replace(/^\/([A-Za-z]:\/)/, '$1');
      }
    } catch {
      normalizedInput = normalizedInput.replace(/^file:\/\//, '');
    }
  }

  normalizedInput = normalizedInput.replace(/^\.\/+/, '').split('\\').join('/');

  const repoRoot = path.resolve(repoPath);
  const absolutePath = path.isAbsolute(normalizedInput)
    ? path.resolve(normalizedInput)
    : path.resolve(repoRoot, normalizedInput);
  const relativePath = path.relative(repoRoot, absolutePath);

  if (!relativePath || relativePath === '.' || relativePath.startsWith('..')) {
    return null;
  }

  return normalizeDiffPath(relativePath);
}

function normalizeDiffPath(filePath: string): string | null {
  if (typeof filePath !== 'string') {
    return null;
  }

  let cleaned = filePath.trim().replace(/^(\+\+\+|---)\s+/, '');
  if (!cleaned || cleaned === '/dev/null') {
    return null;
  }

  // Unquote BEFORE any backslash normalization — otherwise octal escape
  // sequences like \303\251 get corrupted by the \ → / replacement below.
  if (cleaned.startsWith('"') && cleaned.endsWith('"')) {
    cleaned = unquoteGitPath(cleaned.slice(1, -1));
  } else {
    // Only normalize backslashes for plain (Windows-style) paths
    cleaned = cleaned.replace(/\\/g, '/');
  }

  if (!cleaned || cleaned === '/dev/null') {
    return null;
  }

  const withoutPrefix = cleaned.replace(/^(a|b)\//, '').replace(/^\.\//, '');
  return withoutPrefix || null;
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

function compressLineNumbers(lineNumbers: number[]): ChangedLineRange[] {
  if (lineNumbers.length === 0) {
    return [];
  }

  const sortedUnique = Array.from(
    new Set(lineNumbers.filter((line) => Number.isInteger(line) && line > 0))
  ).sort((a, b) => a - b);

  if (sortedUnique.length === 0) {
    return [];
  }

  const ranges: ChangedLineRange[] = [];
  let rangeStart = sortedUnique[0];
  let previous = sortedUnique[0];

  for (let i = 1; i < sortedUnique.length; i += 1) {
    const current = sortedUnique[i];
    if (current === previous + 1) {
      previous = current;
      continue;
    }

    ranges.push({ start: rangeStart, end: previous });
    rangeStart = current;
    previous = current;
  }

  ranges.push({ start: rangeStart, end: previous });
  return ranges;
}
