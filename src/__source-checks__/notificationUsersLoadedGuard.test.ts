import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

// Ported from scripts/checkNotificationUsersLoadedGuard.ts. A static source-text regression check
// (App.tsx can't be imported directly — its top level reads import.meta.env, a Vite-only global),
// not a unit test of exported logic: confirms every App.tsx site that builds a notification
// recipient list by filtering `users` by ROLE is guarded by usersLoadedFromSupabase, so a
// role-filter that runs before the real Supabase fetch resolves can't violate
// notifications_user_id_fkey with demo-seed ids. Kept for regression coverage even though App.tsx
// itself is outside this project's coverage.include scope.

const source = fs.readFileSync('src/App.tsx', 'utf8');

function sliceBetween(startMarker: string, endMarker: string, label: string): string {
  const start = source.indexOf(startMarker);
  if (start === -1) throw new Error(`Could not find start marker for ${label}: ${JSON.stringify(startMarker)}`);
  const end = source.indexOf(endMarker, start);
  if (end === -1) throw new Error(`Could not find end marker for ${label}: ${JSON.stringify(endMarker)}`);
  return source.slice(start, end);
}

describe('App.tsx — role-filter notification sites are guarded by usersLoadedFromSupabase', () => {
  it('the renewal-alert effect early-returns on !usersLoadedFromSupabase', () => {
    const block = sliceBetween(
      'const renewalAlertsCheckedRef = useRef(false);',
      '}, [clients, users, supabaseActive, usersLoadedFromSupabase]);',
      'renewal-alert effect'
    );
    expect(block).toContain('!usersLoadedFromSupabase');
  });

  it("notifyOnClientRegistration's team-lead loop is guarded", () => {
    const block = sliceBetween(
      'const notifyOnClientRegistration = async',
      'notif-client-registered-service-',
      'notifyOnClientRegistration team-lead loop'
    );
    expect(block).toContain('if (!usersLoadedFromSupabase)');
  });

  it("handleSubmitBrief's team-lead notification block is guarded", () => {
    const block = sliceBetween(
      "Notify the relevant department's Team Leader only",
      'notif-brief-submitted-',
      'brief-submission team-lead notification'
    );
    expect(block).toContain('!usersLoadedFromSupabase');
  });

  it('the unrelated duplicate-notification (23505) suppression is unchanged', () => {
    expect(source).toContain("if (error && error.code !== '23505') throw error;");
  });
});
