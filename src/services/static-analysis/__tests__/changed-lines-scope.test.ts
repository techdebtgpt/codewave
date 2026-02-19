import { describe, expect, it } from 'vitest';
import {
  findingMatchesChangedLines,
  parseChangedLineRangesFromUnifiedDiff,
} from '../changed-lines-scope';

function rangesToObject(result: ReturnType<typeof parseChangedLineRangesFromUnifiedDiff>) {
  return Object.fromEntries(result.rangesByFile.entries());
}

describe('changed-lines-scope', () => {
  it('parses changed line ranges from unified diff across files and hunks', () => {
    const diff = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 const one = 1;
-const two = 2;
+const two = 20;
+const three = 3;
 const four = 4;
@@ -10,2 +11,3 @@
 const x = 1;
+const y = 2;
 const z = 3;
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+export const created = true;
+export const value = 2;
diff --git a/src/old.ts b/src/old.ts
deleted file mode 100644
index 4444444..0000000
--- a/src/old.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-export const oldOne = 1;
-export const oldTwo = 2;
`;

    const parsed = parseChangedLineRangesFromUnifiedDiff(diff);

    expect(parsed.parseable).toBe(true);
    expect(rangesToObject(parsed)).toEqual({
      'src/a.ts': [
        { start: 2, end: 3 },
        { start: 12, end: 12 },
      ],
      'src/new.ts': [{ start: 1, end: 2 }],
    });
    expect(parsed.rangesByFile.has('src/old.ts')).toBe(false);
  });

  it('returns parseable false for non-diff content', () => {
    const parsed = parseChangedLineRangesFromUnifiedDiff('feat: update files');

    expect(parsed.parseable).toBe(false);
    expect(parsed.rangesByFile.size).toBe(0);
  });

  it('matches finding file+line to changed ranges using repo-relative normalization', () => {
    const diff = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,3 @@
 export const a = 1;
+export const b = 2;
 export const c = 3;
`;
    const parsed = parseChangedLineRangesFromUnifiedDiff(diff);

    expect(
      findingMatchesChangedLines('/repo/src/a.ts', 2, parsed.rangesByFile, '/repo')
    ).toBe(true);
    expect(
      findingMatchesChangedLines('/repo/src/a.ts', 3, parsed.rangesByFile, '/repo')
    ).toBe(false);
  });

  it('parses C-escaped quoted git paths and matches decoded filenames', () => {
    const diff = `diff --git "a/src/old\\303\\251.ts" "b/src/new\\303\\251.ts"
index 1111111..2222222 100644
--- "a/src/old\\303\\251.ts"
+++ "b/src/new\\303\\251.ts"
@@ -1,2 +1,3 @@
 export const a = 1;
+export const b = 2;
 export const c = 3;
`;
    const parsed = parseChangedLineRangesFromUnifiedDiff(diff);

    expect(parsed.parseable).toBe(true);
    expect(rangesToObject(parsed)).toEqual({
      'src/newé.ts': [{ start: 2, end: 2 }],
    });
    expect(
      findingMatchesChangedLines('/repo/src/newé.ts', 2, parsed.rangesByFile, '/repo')
    ).toBe(true);
  });

  it('parses quoted git paths with escaped quotes', () => {
    const diff = String.raw`diff --git "a/src/old\"name.ts" "b/src/new\"name.ts"
index 1111111..2222222 100644
--- "a/src/old\"name.ts"
+++ "b/src/new\"name.ts"
@@ -1 +1 @@
-const value = "old";
+const value = "new";
`;
    const parsed = parseChangedLineRangesFromUnifiedDiff(diff);

    expect(parsed.parseable).toBe(true);
    expect(rangesToObject(parsed)).toEqual({
      'src/new"name.ts': [{ start: 1, end: 1 }],
    });
    expect(
      findingMatchesChangedLines('/repo/src/new"name.ts', 1, parsed.rangesByFile, '/repo')
    ).toBe(true);
  });
});
