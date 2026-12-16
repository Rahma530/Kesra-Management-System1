import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// Ported from scripts/checkClientRegistrationRoleHelpers.ts (App.tsx can't be imported directly —
// its top level reads import.meta.env, a Vite-only global). Confirms the isAmRole()/
// isManagementRole() consolidation: these were extracted from handleRegisterClient/
// handleBulkAddClient, which previously each re-typed the exact same two role-check expressions.

const source = fs.readFileSync('src/App.tsx', 'utf8');

function countOccurrences(text: string, pattern: RegExp): number {
  return (text.match(pattern) || []).length;
}

describe('isAmRole / isManagementRole helpers', () => {
  it("isAmRole() is defined exactly once with its original expression (role === 'am_team_lead' || role === 'am_agent')", () => {
    expect(
      countOccurrences(source, /function isAmRole\(role: UserRole\): boolean \{\s*return role === 'am_team_lead' \|\| role === 'am_agent';\s*\}/g)
    ).toBe(1);
  });

  it('isManagementRole() is defined exactly once with its original expression', () => {
    expect(
      countOccurrences(
        source,
        /function isManagementRole\(role: UserRole\): boolean \{\s*return role === 'executive' \|\| role === 'head_of_technical' \|\| role === 'am_team_lead';\s*\}/g
      )
    ).toBe(1);
  });
});

describe('handleRegisterClient / handleBulkAddClient call the shared helpers', () => {
  it('both call sites use isAmRole/isManagementRole, with no leftover inline duplication', () => {
    expect(countOccurrences(source, /const isAmRegistration = isAmRole\(currentUser\.role\);/g)).toBe(1);
    expect(countOccurrences(source, /const isManagementRegistration = isManagementRole\(currentUser\.role\);/g)).toBe(1);
    expect(countOccurrences(source, /const isAmUpload = isAmRole\(currentUser\.role\);/g)).toBe(1);
    expect(countOccurrences(source, /const isManagementUpload = isManagementRole\(currentUser\.role\);/g)).toBe(1);
    expect(
      countOccurrences(source, /const isAmRegistration = currentUser\.role === 'am_team_lead' \|\| currentUser\.role === 'am_agent';/g)
    ).toBe(0);
    expect(countOccurrences(source, /const isAmUpload = currentUser\.role === 'am_team_lead' \|\| currentUser\.role === 'am_agent';/g)).toBe(
      0
    );
  });
});

describe('shared user-roster gate (canSeeUserRosterForClientForms)', () => {
  it('is computed exactly once and used at both JSX call sites, with no leftover inline duplication', () => {
    expect(
      countOccurrences(
        source,
        /const canSeeUserRosterForClientForms = currentUser\.role === 'sales' \|\| currentUser\.role === 'am_agent' \|\| usersLoadedFromSupabase;/g
      )
    ).toBe(1);
    expect(countOccurrences(source, /amTeamLeaders=\{canSeeUserRosterForClientForms/g)).toBe(1);
    expect(countOccurrences(source, /users=\{canSeeUserRosterForClientForms \? users : \[\]\}/g)).toBe(1);
    expect(
      countOccurrences(
        source,
        /\(currentUser\.role === 'sales' \|\| currentUser\.role === 'am_agent' \|\| usersLoadedFromSupabase\)\s*\n\s*\? users\.filter/g
      )
    ).toBe(0);
  });
});
