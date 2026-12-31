import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Building2, DollarSign, RefreshCw, Sparkles, Users } from 'lucide-react';
import { ClientRecord, UserRecord } from '../types/database';
import { isCurrentlyActiveClient, isPausedClient, isRenewalApproaching } from '../lib/clientStatus';
import { supabase, fetchOverdueOpenTaskTeams } from '../lib/supabase';

// KMS Executive Assistant — Phase 1 (2026-12-28, see areas/kms-executive-assistant.md): first
// real-data step of the phased plan presented to management. Deliberately narrow scope:
//
//   - Active clients / MRR / renewals-due-soon: reuse the EXACT same, already-approved formulas
//     ClientKpiOverview.tsx (the existing Executive/Head-of-Technical dashboard) already uses —
//     isCurrentlyActiveClient/isPausedClient/isRenewalApproaching from lib/clientStatus.ts — so
//     this screen can never show a different "active clients" or "MRR" number than the Dashboard
//     tab already shows for the exact same data. No new business logic for these three.
//   - Overdue tasks: NOT derived from the `clients`/`tasks` props App.tsx's loadData() already
//     holds, because that tasks array is deliberately windowed (see fetchOverdueOpenTaskTeams's
//     own comment in lib/supabase.ts) and would under-report. Fetched instead via one dedicated,
//     lightweight, on-demand query (team-id column only) that runs when this screen opens.
//
// Explicitly OUT of scope for Phase 1 (flagged back to her, not silently skipped):
//   - A revenue "achieved this cycle vs last cycle" figure — ClientRenewalsPage.tsx's Achieved
//     total already combines renewal payments + Upsells + New Client registrations + Percentage
//     commissions behind real, still-evolving logic (PR #555, 2026-12-28). Recomputing that here
//     independently would risk a second, drifting source of truth for the same number — needs
//     extracting as a shared helper first, not duplicating.
//   - Free-text natural-language questions — needs the existing ai-router Edge Function wired to
//     real KMS data read-only, a separate, larger piece.
//   - Daily notifications to management — needs a scheduled job (Edge Function on a cron), not
//     built yet.
// The "ask" panel below therefore answers a fixed set of real questions, not open text yet.

interface ExecutiveAssistantPageProps {
  currentUser: UserRecord;
  clients: ClientRecord[];
}

const StatTile: React.FC<{
  label: string;
  value: string | number;
  icon: React.ComponentType<{ className?: string }>;
  caption?: string;
  accent?: string;
}> = ({ label, value, icon: Icon, caption, accent }) => (
  <div className="p-4 rounded-xl bg-stone-900/60 border border-stone-800">
    <div className="flex items-center justify-between text-stone-400 mb-1.5">
      <span className="text-[11px] font-semibold">{label}</span>
      <Icon className="w-4 h-4" style={accent ? { color: accent } : undefined} />
    </div>
    <p className="text-2xl font-bold" style={{ color: accent || 'var(--text-hi)' }}>
      {value}
    </p>
    {caption && <p className="text-[10px] text-stone-500 mt-1">{caption}</p>}
  </div>
);

const formatMoney = (n: number): string => `${Math.round(n).toLocaleString('en-US')}`;

export const ExecutiveAssistantPage: React.FC<ExecutiveAssistantPageProps> = ({ clients }) => {
  const [overdueByTeam, setOverdueByTeam] = useState<Record<string, number> | null>(null);
  const [overdueLoading, setOverdueLoading] = useState(true);
  const [overdueError, setOverdueError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setOverdueLoading(true);
      setOverdueError(null);
      const todayIso = new Date().toISOString().slice(0, 10);
      const { data, error } = await fetchOverdueOpenTaskTeams(supabase, todayIso);
      if (cancelled) return;
      if (error) {
        setOverdueError(error.message || 'تعذّر تحميل عدد المهام المتأخرة.');
        setOverdueLoading(false);
        return;
      }
      const byTeam: Record<string, number> = {};
      (data || []).forEach((row) => {
        const team = row.team || 'بدون فريق';
        byTeam[team] = (byTeam[team] || 0) + 1;
      });
      setOverdueByTeam(byTeam);
      setOverdueLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeClients = useMemo(() => clients.filter(isCurrentlyActiveClient), [clients]);
  const mrr = useMemo(
    () =>
      clients
        .filter((c) => c.status === 'active' || c.status === 'renewal' || isPausedClient(c))
        .reduce((sum, c) => sum + (c.contract_value || 0), 0),
    [clients]
  );
  const renewalsDueSoon = useMemo(
    () => clients.filter((c) => isRenewalApproaching(c, 30)),
    [clients]
  );

  const overdueTotal = overdueByTeam
    ? (Object.values(overdueByTeam) as number[]).reduce((a: number, b: number) => a + b, 0)
    : null;

  const askTotalOverdue = () => {
    if (overdueLoading) {
      setAnswer('بجيب العدد دلوقتي...');
      return;
    }
    if (overdueError || overdueByTeam === null) {
      setAnswer('معرفتش أجيب عدد المهام المتأخرة دلوقتي — جرّبي تاني كمان شوية.');
      return;
    }
    const breakdown = (Object.entries(overdueByTeam) as [string, number][])
      .sort((a, b) => b[1] - a[1])
      .map(([team, count]) => `${team}: ${count}`)
      .join('، ');
    setAnswer(
      overdueTotal === 0
        ? 'مفيش أي مهمة متأخرة دلوقتي 🎉'
        : `فيه ${overdueTotal} مهمة متأخرة دلوقتي${breakdown ? ` — موزعة كالتالي: ${breakdown}` : ''}.`
    );
  };

  const askActiveClients = () => {
    setAnswer(`عدد العملاء الـ Active دلوقتي هو ${activeClients.length} عميل.`);
  };

  const askRenewalsSoon = () => {
    if (renewalsDueSoon.length === 0) {
      setAnswer('مفيش عملاء عقودهم هتخلص خلال الـ 30 يوم الجايين.');
      return;
    }
    const names = renewalsDueSoon
      .slice(0, 8)
      .map((c) => c.name)
      .join('، ');
    setAnswer(
      `فيه ${renewalsDueSoon.length} عميل عقودهم قربت تخلص خلال 30 يوم: ${names}${
        renewalsDueSoon.length > 8 ? '...' : ''
      }`
    );
  };

  const askMrr = () => {
    setAnswer(`القيمة الشهرية الإجمالية للعقود الحالية (MRR) هي ${formatMoney(mrr)}.`);
  };

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-lg font-bold flex items-center gap-2" style={{ color: 'var(--text-hi)' }}>
            <Sparkles className="w-5 h-5" style={{ color: 'var(--purple)' }} />
            المساعد الإداري الذكي
          </h2>
          <p className="text-xs text-stone-500 mt-1">
            المرحلة الأولى (تجربة أولية) — أرقام حقيقية من KMS، للقراءة فقط، بدون أي تعديل على البيانات.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatTile label="عملاء Active" value={activeClients.length} icon={Users} />
        <StatTile
          label="القيمة الشهرية للعقود (MRR)"
          value={formatMoney(mrr)}
          icon={DollarSign}
          accent="var(--roas-good)"
        />
        <StatTile label="عقود هتخلص خلال 30 يوم" value={renewalsDueSoon.length} icon={RefreshCw} />
        <StatTile
          label="مهام متأخرة"
          value={overdueLoading ? '...' : overdueError ? '—' : overdueTotal ?? 0}
          icon={AlertTriangle}
          accent={overdueTotal && overdueTotal > 0 ? 'var(--roas-bad)' : undefined}
        />
      </div>

      <div className="p-4 rounded-xl bg-stone-900/60 border border-stone-800 space-y-3">
        <h3 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-hi)' }}>
          <Building2 className="w-4 h-4" style={{ color: 'var(--purple)' }} />
          اسألي المساعد
        </h3>
        <p className="text-[11px] text-stone-500">
          أسئلة جاهزة دلوقتي (المرحلة الأولى) — الأسئلة المفتوحة بالعربي الحر هتتضاف في خطوة لاحقة.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={askActiveClients}
            className="px-3 py-2 rounded-lg text-xs font-semibold bg-stone-800 hover:bg-stone-700 transition-colors"
            style={{ color: 'var(--text-hi)' }}
          >
            كام عميل Active دلوقتي؟
          </button>
          <button
            onClick={askMrr}
            className="px-3 py-2 rounded-lg text-xs font-semibold bg-stone-800 hover:bg-stone-700 transition-colors"
            style={{ color: 'var(--text-hi)' }}
          >
            ايه القيمة الشهرية للعقود الحالية؟
          </button>
          <button
            onClick={askRenewalsSoon}
            className="px-3 py-2 rounded-lg text-xs font-semibold bg-stone-800 hover:bg-stone-700 transition-colors"
            style={{ color: 'var(--text-hi)' }}
          >
            مين العملاء اللي عقودهم قربت تخلص؟
          </button>
          <button
            onClick={askTotalOverdue}
            className="px-3 py-2 rounded-lg text-xs font-semibold bg-stone-800 hover:bg-stone-700 transition-colors"
            style={{ color: 'var(--text-hi)' }}
          >
            كام مهمة متأخرة ولأي فريق؟
          </button>
        </div>
        {answer && (
          <div
            className="p-3 rounded-lg text-xs leading-relaxed"
            style={{ background: 'var(--gradient-card)', border: '1px solid var(--purple)', color: 'var(--white)' }}
          >
            {answer}
          </div>
        )}
      </div>
    </div>
  );
};
