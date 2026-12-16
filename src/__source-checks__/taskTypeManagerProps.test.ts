import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Ported from scripts/checkTaskTypeManagerProps.ts. A static source-text regression check: this
// project has no @types/react/@types/react-dom installed, so a JSX element with a missing prop
// produces zero tsc errors (every JSX expression types as `any`) — only a text-level scan like
// this one catches a render site silently dropping a required prop. Scans the whole src tree so a
// future second render site is caught automatically, same as the original script.

const SRC_DIR = path.join(process.cwd(), 'src');

const CHECKS: { tag: string; requiredProps: string[] }[] = [
  {
    tag: '<CrossTeamTaskBoard',
    requiredProps: [
      'taskTypes', 'onCreateTaskType', 'onUpdateTaskType', 'taskDirectoryUsers', 'taskAssignees',
      'platforms', 'taskPlatformLinks', 'onCreatePlatform', 'onUpdatePlatform',
      'briefs', 'briefFieldSchemas',
    ],
  },
  {
    tag: '<TaskTypeInlineManager',
    requiredProps: ['taskTypes', 'scopeTeam', 'onSelectType', 'onCreateTaskType', 'onUpdateTaskType'],
  },
  { tag: '<DailyOperationsModule', requiredProps: ['taskDirectoryUsers', 'onUpdateDailyLog', 'onDeleteDailyLog'] },
  { tag: '<MyWorkHub', requiredProps: ['onUpdateDailyLog', 'onDeleteDailyLog'] },
  { tag: '<ReportsHub', requiredProps: ['onUpdateDailyLog', 'onDeleteDailyLog'] },
];

function listSourceFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(full));
    } else if (/\.tsx$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

// Finds the index of the '>' (or the '>' of a trailing '/>') that closes the opening tag starting
// at `startIdx`, tracking brace depth and string literals so a stray '>' inside an attribute value
// never terminates the scan early.
function findOpeningTagEnd(text: string, startIdx: number): number {
  let i = startIdx;
  let braceDepth = 0;
  let inString: string | null = null;
  while (i < text.length) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === inString) inString = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
      i++;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === '}') {
      braceDepth--;
      i++;
      continue;
    }
    if (braceDepth === 0 && ch === '>') return i;
    i++;
  }
  return -1;
}

interface Violation {
  file: string;
  tag: string;
  missing: string[];
}

function checkTag(text: string, relPath: string, tag: string, requiredProps: string[], violations: Violation[]): void {
  let searchFrom = 0;
  while (true) {
    const tagStart = text.indexOf(tag, searchFrom);
    if (tagStart === -1) break;
    const afterTag = text[tagStart + tag.length];
    if (afterTag && /[A-Za-z0-9_]/.test(afterTag)) {
      searchFrom = tagStart + tag.length;
      continue;
    }
    const tagEnd = findOpeningTagEnd(text, tagStart + tag.length);
    if (tagEnd === -1) break;
    const tagText = text.slice(tagStart, tagEnd + 1);
    const missing = requiredProps.filter((prop) => !new RegExp(`[\\s{]${prop}=`).test(tagText));
    if (missing.length > 0) violations.push({ file: relPath, tag, missing });
    searchFrom = tagEnd + 1;
  }
}

describe('every render site of the Task Types-related components passes its required props', () => {
  it('no render site is missing a required prop', () => {
    const violations: Violation[] = [];
    for (const absPath of listSourceFiles(SRC_DIR)) {
      const relPath = path.relative(process.cwd(), absPath).split(path.sep).join('/');
      const text = fs.readFileSync(absPath, 'utf8');
      for (const { tag, requiredProps } of CHECKS) {
        checkTag(text, relPath, tag, requiredProps, violations);
      }
    }
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });
});
