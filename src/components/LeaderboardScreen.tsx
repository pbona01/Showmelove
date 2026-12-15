import { ArrowLeft, Crown, Heart, Loader2, Trophy } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatCoinCount } from '../config/economy';
import { useShowmelove } from '../context/ShowmeloveContext';
import { supabase } from '../lib/supabase';

interface LeaderboardScreenProps {
  onBack: () => void;
}

interface LeaderboardEntry {
  key: string;
  label: string;
  gifts: number;
  sprays: number;
  totalCoins: number;
}

export function LeaderboardScreen({ onBack }: LeaderboardScreenProps) {
  const { state } = useShowmelove();
  const [remoteLeaders, setRemoteLeaders] = useState<LeaderboardEntry[] | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('get_community_leaderboard', { p_limit: 25 });
        if (!active) return;
        if (!error && Array.isArray(data)) {
          setRemoteLeaders(
            data.map((row: Record<string, unknown>, idx: number) => {
              const handle = String(row.username || row.display_name || `member_${idx + 1}`);
              const gifts = Number(row.gifts_coins || 0);
              const sprays = Number(row.sprays_coins || 0);
              const totalCoins = Number(row.total_coins || gifts + sprays);
              return {
                key: `${handle}_${idx}`,
                label: handle.startsWith('@') ? handle : `@${handle}`,
                gifts,
                sprays,
                totalCoins,
              };
            }),
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const localLeaders = useMemo<LeaderboardEntry[]>(() => {
    const totals = new Map<string, { gifts: number; sprays: number }>();
    const add = (email: string, kind: 'gifts' | 'sprays', coins: number) => {
      const current = totals.get(email) ?? { gifts: 0, sprays: 0 };
      current[kind] += coins;
      totals.set(email, current);
    };
    state.gifts.forEach((gift) => {
      if (gift.senderEmail) add(gift.senderEmail.toLowerCase(), 'gifts', gift.coinsSpent);
    });
    state.sprayTransactions.forEach((spray) =>
      add(spray.senderEmail.toLowerCase(), 'sprays', spray.grossCoins),
    );
    return [...totals.entries()]
      .map(([email, total]) => ({
        key: email,
        label: `@${email.split('@')[0]}`,
        ...total,
        totalCoins: total.gifts + total.sprays,
      }))
      .sort((a, b) => b.totalCoins - a.totalCoins);
  }, [state.gifts, state.sprayTransactions]);

  const leaders = remoteLeaders && remoteLeaders.length > 0 ? remoteLeaders : localLeaders;

  return (
    <div className="mx-auto max-w-2xl space-y-5 pb-10">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl px-3 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-raised)] cursor-pointer"
      >
        <ArrowLeft className="h-4 w-4" /> Back to Wallet Home
      </button>

      <section className="overflow-hidden rounded-[30px] bg-gradient-to-br from-[#2A1535] via-[#7C2358] to-[#F0A62B] p-6 text-white shadow-xl sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold tracking-[0.14em] text-white/75">
              SHOWMELOVE COMMUNITY
            </p>
            <h1 className="mt-2 text-3xl font-bold">Most Love Shown</h1>
            <p className="mt-2 max-w-md text-sm text-white/80">
              Ranked by all Love Coins sent through gifts and sprays across the app.
            </p>
          </div>
          <Trophy className="h-10 w-10 text-[#FFE28A] shrink-0" />
        </div>
      </section>

      <section className="apple-card rounded-[28px] p-4 sm:p-5">
        {loading && leaders.length === 0 ? (
          <div className="py-10 flex items-center justify-center gap-2 text-sm text-[var(--text-secondary)]">
            <Loader2 className="h-4 w-4 animate-spin text-[#FF2385]" />
            <span>Loading community rankings…</span>
          </div>
        ) : leaders.length === 0 ? (
          <p className="py-8 text-center text-sm text-[var(--text-secondary)]">
            Be the first person to show some love.
          </p>
        ) : (
          <ol className="divide-y divide-[var(--border-subtle)]">
            {leaders.map((leader, index) => (
              <li key={leader.key} className="flex items-center gap-3 py-3.5">
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-black ${
                    index === 0
                      ? 'bg-[#F7C948] text-[#4A2B00]'
                      : index === 1
                        ? 'bg-slate-200 text-slate-800'
                        : index === 2
                          ? 'bg-amber-700/80 text-white'
                          : 'bg-[var(--bg-raised)] text-[var(--text-secondary)]'
                  }`}
                >
                  {index === 0 ? <Crown className="h-5 w-5" /> : index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-[var(--text-primary)]">
                    {leader.label}
                  </p>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Gifts {formatCoinCount(leader.gifts)} · Sprays {formatCoinCount(leader.sprays)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="inline-flex items-center gap-1 text-base font-bold tabular-nums text-[#E10B5C] dark:text-[#FF7AA8]">
                    <Heart className="h-3.5 w-3.5 fill-current" />
                    {formatCoinCount(leader.totalCoins)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
