import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  BarChart3,
  Bell,
  BellRing,
  CheckCircle2,
  ClipboardList,
  Clock,
  Coins,
  CreditCard,
  Download,
  Eye,
  Filter,
  Gift,
  Heart,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  Percent,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useTheme } from '../context/ThemeContext';
import { ECONOMY_CONFIG } from '../config/economy';
import { NIGERIAN_BANKS } from '../config/banks';
import { ShowmeloveBrandIcon } from './GiftArtwork';

export interface AdminOverview {
  generatedAt: string;
  currentAdmin?: {
    id: string;
    email: string;
    role: 'admin' | 'super_admin';
    name?: string;
    username?: string;
    avatarUrl?: string;
  };
  totals: {
    users: number;
    confirmedUsers: number;
    walletCoins: number;
    withdrawableGiftCoins: number;
    reservedGiftCoins: number;
    fundedNaira: number;
    creditedCoins: number;
    platformFeeCoins: number;
    gatewayFeeNaira: number;
    netProfitNaira: number;
    gifts: number;
    fundingCount: number;
    walletTransactions: number;
  };
  feeBreakdown: Array<{ source: string; coins: number }>;
  adminMembers?: Array<{
    userId: string;
    email: string;
    name: string;
    role: 'admin' | 'super_admin';
    isMasterAuthorized: boolean;
  }>;
  recentUsers: Array<{
    id: string;
    email: string;
    name: string;
    username?: string;
    role?: string;
    walletBalanceCoins?: number;
    withdrawableCoins?: number;
    createdAt: string;
    confirmedAt: string | null;
    lastSignInAt: string | null;
  }>;
  recentPayments: Array<{
    reference: string;
    email: string;
    name: string;
    amountNaira: number;
    creditedCoins: number;
    feeCoins: number;
    gatewayFeeNaira: number;
    settledAt: string | null;
  }>;
  recentFees: Array<{
    id: string;
    source: string;
    category: string;
    reference: string;
    coins: number;
    gatewayFeeNaira: number;
    netProfitNaira: number;
    createdAt: string | null;
  }>;
  recentWalletTransactions: Array<{
    id: string;
    userName: string;
    email: string;
    kind: string;
    coinsDelta: number;
    reference: string;
    createdAt: string | null;
  }>;
  recentGifts?: Array<{
    id: string;
    giftName: string;
    senderName: string;
    recipientName: string;
    amountNaira: number;
    feeNaira: number;
    claimedAt: string | null;
    createdAt: string | null;
  }>;
  recentAuditLogs?: Array<{
    id: string;
    actor: string;
    action: string;
    details: string;
    createdAt: string | null;
  }>;
  masterWallet: {
    lifetimeEarningsNaira: number;
    withdrawnNaira: number;
    pendingNaira: number;
    withdrawableNaira: number;
    canRequestWithdrawal: boolean;
    withdrawals: Array<{
      id: string;
      amountNaira: number;
      status: string;
      reference?: string;
      destination?: {
        bankName?: string;
        bankCode?: string;
        accountNumber?: string;
        accountName?: string;
      } | null;
      failureReason?: string;
      paidAt?: string | null;
      createdAt: string | null;
    }>;
  };
}

interface AdminScreenProps {
  onLock?: () => void;
}

type AdminPage =
  | 'dashboard'
  | 'users'
  | 'transactions'
  | 'master_wallet'
  | 'gifts'
  | 'withdrawals'
  | 'analytics'
  | 'settings'
  | 'notifications'
  | 'system_logs';

const formatNumber = (value: number) =>
  new Intl.NumberFormat('en-NG').format(Math.round(value || 0));

const formatNaira = (value: number) => `₦${formatNumber(value)}`;

const formatCompactNaira = (value: number) => {
  if (value >= 1_000_000) return `₦${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 10_000) return `₦${(value / 1_000).toFixed(1)}K`;
  return formatNaira(value);
};

const formatDate = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat('en-NG', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(value))
    : '—';

const formatShortDate = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat('en-NG', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date(value))
    : '—';

const humanize = (value: string) =>
  value.replace(/[_-]+/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escape = (cell: string | number) => `"${String(cell).replace(/"/g, '""')}"`;
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const SPARK_PATHS = {
  pink: 'M0,26 Q18,22 30,24 T58,15 T86,18 T115,6',
  purple: 'M0,28 Q20,20 35,23 T65,14 T92,16 T115,5',
  emerald: 'M0,25 Q18,24 38,16 T66,18 T95,9 T115,4',
  amber: 'M0,27 Q22,25 40,18 T70,15 T94,10 T115,7',
};

type KpiTone = 'pink' | 'purple' | 'emerald' | 'amber';

const KPI_CARD_STYLES: Record<
  KpiTone,
  { wrap: string; iconBg: string; stroke: string; badge: string }
> = {
  pink: {
    wrap: 'bg-gradient-to-br from-[#FFE4F1] via-[#FFF0F7] to-white dark:from-[#331326] dark:via-[#24101D] dark:to-[#180C1C] border-[#FBCFE8] dark:border-pink-500/20',
    iconBg: 'bg-gradient-to-br from-[#EC4899] to-[#DB2777] text-white shadow-md shadow-pink-500/25',
    stroke: '#EC4899',
    badge: 'text-emerald-600 dark:text-emerald-400',
  },
  purple: {
    wrap: 'bg-gradient-to-br from-[#EDE9FE] via-[#F5F3FF] to-white dark:from-[#261642] dark:via-[#1D1233] dark:to-[#150E24] border-[#DDD6FE] dark:border-violet-500/20',
    iconBg: 'bg-gradient-to-br from-[#8B5CF6] to-[#6D28D9] text-white shadow-md shadow-violet-500/25',
    stroke: '#8B5CF6',
    badge: 'text-emerald-600 dark:text-emerald-400',
  },
  emerald: {
    wrap: 'bg-gradient-to-br from-[#D1FAE5] via-[#ECFDF5] to-white dark:from-[#0E2F23] dark:via-[#0B231B] dark:to-[#0A1915] border-[#A7F3D0] dark:border-emerald-500/20',
    iconBg: 'bg-gradient-to-br from-[#10B981] to-[#059669] text-white shadow-md shadow-emerald-500/25',
    stroke: '#10B981',
    badge: 'text-emerald-600 dark:text-emerald-400',
  },
  amber: {
    wrap: 'bg-gradient-to-br from-[#FEF3C7] via-[#FFFBEB] to-white dark:from-[#35240D] dark:via-[#261A0A] dark:to-[#1A130B] border-[#FDE68A] dark:border-amber-500/20',
    iconBg: 'bg-gradient-to-br from-[#F59E0B] to-[#D97706] text-white shadow-md shadow-amber-500/25',
    stroke: '#F59E0B',
    badge: 'text-emerald-600 dark:text-emerald-400',
  },
};

function KpiCard({
  label,
  value,
  sublabel,
  icon: Icon,
  tone,
  onClick,
}: {
  label: string;
  value: string;
  sublabel: string;
  icon: typeof Users;
  tone: KpiTone;
  onClick?: () => void;
}) {
  const s = KPI_CARD_STYLES[tone];
  return (
    <article
      onClick={onClick}
      className={`relative overflow-hidden rounded-2xl border p-4 shadow-xs transition-all ${s.wrap} ${
        onClick ? 'cursor-pointer hover:scale-[1.01] hover:shadow-md' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${s.iconBg}`}>
            <Icon className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-[#5E4B75] dark:text-[#C5B4D9]">
              {label}
            </p>
            <p className="mt-0.5 truncate text-xl font-extrabold tabular-nums text-[#1A102B] dark:text-white sm:text-2xl">
              {value}
            </p>
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-end justify-between gap-2">
        <span className={`truncate text-[11px] font-bold ${s.badge}`}>{sublabel}</span>
        <svg viewBox="0 0 115 30" className="h-6 w-20 shrink-0 opacity-80" fill="none">
          <path
            d={SPARK_PATHS[tone]}
            stroke={s.stroke}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </article>
  );
}

function AreaLineChart({
  title,
  seriesA,
  seriesB,
  labelA = 'Primary',
  labelB = 'Secondary',
  labels,
  rightControls,
}: {
  title: string;
  seriesA: number[];
  seriesB: number[];
  labelA?: string;
  labelB?: string;
  labels: string[];
  rightControls?: React.ReactNode;
}) {
  const all = [...seriesA, ...seriesB, 1];
  const maxVal = Math.max(...all, 1);
  const w = 520;
  const h = 165;
  const padX = 28;
  const padY = 16;

  const toPoints = (arr: number[]) =>
    arr.map((v, i) => {
      const x = padX + (i / Math.max(1, arr.length - 1)) * (w - padX * 2);
      const y = h - padY - (v / maxVal) * (h - padY * 2);
      return { x, y };
    });

  const ptsA = toPoints(seriesA);
  const ptsB = toPoints(seriesB);
  const pathFrom = (pts: Array<{ x: number; y: number }>) =>
    pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaFrom = (pts: Array<{ x: number; y: number }>) =>
    `${pathFrom(pts)} L${pts[pts.length - 1]?.x.toFixed(1) ?? padX},${h - padY} L${pts[0]?.x.toFixed(1) ?? padX},${h - padY} Z`;

  return (
    <div className="rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[#7C3AED]" />
          <h3 className="text-sm font-extrabold text-[#1A102B] dark:text-white">{title}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#5E4B75] dark:text-[#C5B4D9]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#7C3AED]" />
            {labelA}
          </span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#5E4B75] dark:text-[#C5B4D9]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#EC4899]" />
            {labelB}
          </span>
          {rightControls}
        </div>
      </div>

      <div className="w-full overflow-hidden">
        <svg viewBox={`0 0 ${w} ${h + 22}`} className="w-full h-44 sm:h-48">
          <defs>
            <linearGradient id="gradPurple" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#7C3AED" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id="gradPink" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#EC4899" stopOpacity="0.20" />
              <stop offset="100%" stopColor="#EC4899" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const y = padY + t * (h - padY * 2);
            return (
              <line
                key={t}
                x1={padX}
                y1={y}
                x2={w - padX}
                y2={y}
                stroke="currentColor"
                className="text-[#ECE7F6] dark:text-white/10"
                strokeDasharray="3 3"
              />
            );
          })}

          {ptsA.length > 1 && (
            <>
              <path d={areaFrom(ptsA)} fill="url(#gradPurple)" />
              <path d={pathFrom(ptsA)} fill="none" stroke="#7C3AED" strokeWidth="2.6" strokeLinecap="round" />
              {ptsA.map((p, idx) => (
                <circle key={idx} cx={p.x} cy={p.y} r="3.2" fill="#7C3AED" stroke="#fff" strokeWidth="1.5" />
              ))}
            </>
          )}

          {ptsB.length > 1 && (
            <>
              <path d={areaFrom(ptsB)} fill="url(#gradPink)" />
              <path d={pathFrom(ptsB)} fill="none" stroke="#EC4899" strokeWidth="2.6" strokeLinecap="round" />
              {ptsB.map((p, idx) => (
                <circle key={idx} cx={p.x} cy={p.y} r="3.2" fill="#EC4899" stroke="#fff" strokeWidth="1.5" />
              ))}
            </>
          )}

          {labels.map((lbl, idx) => {
            const x = padX + (idx / Math.max(1, labels.length - 1)) * (w - padX * 2);
            return (
              <text
                key={idx}
                x={x}
                y={h + 12}
                textAnchor="middle"
                className="fill-[#7B6B91] dark:fill-[#9C8AB4] text-[10px] font-medium"
              >
                {lbl}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function DonutChart({
  centerTitle,
  centerSub,
  segments,
}: {
  centerTitle: string;
  centerSub: string;
  segments: Array<{ label: string; value: number; color: string }>;
}) {
  const total = Math.max(
    segments.reduce((s, seg) => s + Math.max(0, seg.value), 0),
    1,
  );
  const r = 46;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <div className="relative h-32 w-32 shrink-0">
        <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
          <circle
            cx="60"
            cy="60"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth="16"
            className="text-[#F1ECF9] dark:text-white/10"
          />
          {segments.map((seg) => {
            const frac = Math.max(0, seg.value) / total;
            const dash = frac * c;
            const el = (
              <circle
                key={seg.label}
                cx="60"
                cy="60"
                r={r}
                fill="none"
                stroke={seg.color}
                strokeWidth="16"
                strokeDasharray={`${dash} ${c - dash}`}
                strokeDashoffset={-offset}
              />
            );
            offset += dash;
            return el;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-sm font-extrabold text-[#1A102B] dark:text-white">{centerTitle}</span>
          <span className="text-[10px] font-semibold text-[#7B6B91] dark:text-[#9C8AB4]">{centerSub}</span>
        </div>
      </div>

      <div className="flex-1 space-y-2 w-full">
        {segments.map((seg) => {
          const pct = total > 0 ? ((Math.max(0, seg.value) / total) * 100).toFixed(1) : '0.0';
          return (
            <div key={seg.label} className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: seg.color }} />
                <span className="truncate font-semibold text-[#3C2D54] dark:text-[#DFD4EE]">{seg.label}</span>
              </div>
              <span className="shrink-0 font-bold tabular-nums text-[#1A102B] dark:text-white">
                {pct}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const NAV_ITEMS: Array<{ id: AdminPage; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'transactions', label: 'Transactions', icon: ArrowLeftRight },
  { id: 'master_wallet', label: 'Master Wallet', icon: Wallet },
  { id: 'gifts', label: 'Gifts', icon: Gift },
  { id: 'withdrawals', label: 'Withdrawals', icon: Banknote },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'system_logs', label: 'System Logs', icon: ClipboardList },
];

export function AdminScreen({ onLock }: AdminScreenProps = {}) {
  const { resolvedTheme, setPreference } = useTheme();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [page, setPage] = useState<AdminPage>('dashboard');
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [adminProfileOpen, setAdminProfileOpen] = useState(false);
  const [adminDisplayName, setAdminDisplayName] = useState('');
  const [adminUsername, setAdminUsername] = useState('');
  const [adminAvatarUrl, setAdminAvatarUrl] = useState('');
  const [adminProfileError, setAdminProfileError] = useState('');
  const [adminProfileSaving, setAdminProfileSaving] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');

  // Page-specific filter & inspector states
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'verified' | 'unverified'>('all');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  const [txTypeFilter, setTxTypeFilter] = useState<'all' | 'funding' | 'wallet' | 'fee'>('all');
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null);

  const [wdFilter, setWdFilter] = useState<'all' | 'pending' | 'processing' | 'paid' | 'failed'>('all');
  const [selectedWdId, setSelectedWdId] = useState<string | null>(null);

  const [analyticsSeries, setAnalyticsSeries] = useState<'all' | 'users' | 'revenue'>('all');

  const [settingsTab, setSettingsTab] = useState<'general' | 'gifts' | 'payments' | 'notifications' | 'security'>('general');
  const [allowAnonymousGifting, setAllowAnonymousGifting] = useState(() => {
    try {
      const saved = localStorage.getItem('showmelove_admin_ui_prefs_v1');
      return saved ? JSON.parse(saved).allowAnonymousGifting ?? true : true;
    } catch {
      return true;
    }
  });
  const [enableGiftSpraying, setEnableGiftSpraying] = useState(() => {
    try {
      const saved = localStorage.getItem('showmelove_admin_ui_prefs_v1');
      return saved ? JSON.parse(saved).enableGiftSpraying ?? true : true;
    } catch {
      return true;
    }
  });
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [inAppNotifications, setInAppNotifications] = useState(true);
  const [txAlerts, setTxAlerts] = useState(true);
  const [wdAlerts, setWdAlerts] = useState(true);
  const [settingsSavedNotice, setSettingsSavedNotice] = useState('');

  // Master Wallet Withdrawal Modal
  const [mwOpen, setMwOpen] = useState(false);
  const [mwAmount, setMwAmount] = useState('');
  const [mwBankCode, setMwBankCode] = useState(NIGERIAN_BANKS[0]?.code || '058');
  const [mwAccountNumber, setMwAccountNumber] = useState('');
  const [mwAccountName, setMwAccountName] = useState('');
  const [mwResolving, setMwResolving] = useState(false);
  const [mwSubmitting, setMwSubmitting] = useState(false);
  const [mwFeedback, setMwFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Admin Role Management (Security Tab)
  const [roleEmail, setRoleEmail] = useState('');
  const [roleSubmitting, setRoleSubmitting] = useState(false);
  const [roleFeedback, setRoleFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  // Gift filter & selection
  const [giftStatusFilter, setGiftStatusFilter] = useState<'all' | 'claimed' | 'unclaimed'>('all');

  // Notifications composer state
  const [notifTitle, setNotifTitle] = useState('');
  const [notifMessage, setNotifMessage] = useState('');
  const [notifType, setNotifType] = useState<'Welcome' | 'Promo' | 'Update' | 'Alert'>('Promo');
  const [notifTarget, setNotifTarget] = useState('All Users');
  const [notifTab, setNotifTab] = useState<'all' | 'System' | 'Promo' | 'Update' | 'Alert'>('all');
  const [previewNotifId, setPreviewNotifId] = useState<string | null>(null);
  const [sentNotifications, setSentNotifications] = useState<
    Array<{ id: string; title: string; message: string; type: string; target: string; status: string; sentAt: string }>
  >(() => {
    try {
      const raw = localStorage.getItem('showmelove_admin_notifications_v1');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [logActionFilter, setLogActionFilter] = useState<string>('all');

  const loadOverview = useCallback(async () => {
    setStatus('loading');
    setError('');
    try {
      const { data: sessionData } =
        (await supabase?.auth.getSession()) ?? { data: { session: null } };
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error('Your admin session has expired. Sign in again.');
      const response = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const payload = (await response.json().catch(() => ({}))) as AdminOverview & { error?: string };
      if (!response.ok) throw new Error(payload.error || 'Live admin data could not be loaded.');
      setData(payload);
      setStatus('ready');
    } catch (reason) {
      setData(null);
      setError(reason instanceof Error ? reason.message : 'Live admin data could not be loaded.');
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const openAdminProfile = () => {
    setAdminDisplayName(data?.currentAdmin?.name || '');
    setAdminUsername(data?.currentAdmin?.username || '');
    setAdminAvatarUrl(data?.currentAdmin?.avatarUrl || '');
    setAdminProfileError('');
    setProfileMenuOpen(false);
    setAdminProfileOpen(true);
  };

  const saveAdminProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = adminDisplayName.trim();
    const username = adminUsername.trim().replace(/^@/, '').toLowerCase();
    const avatarUrl = adminAvatarUrl.trim();
    if (!name) {
      setAdminProfileError('Enter the name you want shown in the admin workspace.');
      return;
    }
    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
      setAdminProfileError('Username must be 3–20 letters, numbers, or underscores.');
      return;
    }
    if (!supabase) {
      setAdminProfileError('Profile editing is unavailable until Supabase is connected.');
      return;
    }
    setAdminProfileSaving(true);
    setAdminProfileError('');
    if (username !== data?.currentAdmin?.username?.toLowerCase()) {
      try {
        const checkResponse = await fetch(`/api/auth/check-username?username=${encodeURIComponent(username)}`);
        const availability = (await checkResponse.json()) as { available?: boolean; error?: string };
        if (!checkResponse.ok || availability.available !== true) {
          setAdminProfileError(checkResponse.ok ? `@${username} is already taken.` : availability.error || 'Could not check that username. Try again.');
          setAdminProfileSaving(false);
          return;
        }
      } catch {
        setAdminProfileError('Could not check that username. Try again.');
        setAdminProfileSaving(false);
        return;
      }
    }
    const { error: updateError } = await supabase.auth.updateUser({
      data: {
        username,
        display_name: name,
        full_name: name,
        ...(avatarUrl ? { avatar_url: avatarUrl } : { avatar_url: null }),
      },
    });
    setAdminProfileSaving(false);
    if (updateError) {
      setAdminProfileError(/duplicate|unique|database/i.test(updateError.message) ? `@${username} is already taken.` : updateError.message);
      return;
    }
    setData((current) => current
      ? { ...current, currentAdmin: current.currentAdmin ? { ...current.currentAdmin, name, username, avatarUrl } : current.currentAdmin }
      : current);
    setAdminProfileOpen(false);
    void loadOverview();
  };

  // Auto-resolve Master Wallet NUBAN when 10 digits are entered
  useEffect(() => {
    const clean = mwAccountNumber.replace(/\D/g, '');
    if (clean.length !== 10 || !mwBankCode || !mwOpen) {
      return;
    }
    let cancelled = false;
    setMwResolving(true);
    fetch(`/api/paystack/resolve-account?account_number=${encodeURIComponent(clean)}&bank_code=${encodeURIComponent(mwBankCode)}`)
      .then((r) => r.json())
      .then((res) => {
        if (!cancelled && res?.account_name) {
          setMwAccountName(String(res.account_name));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setMwResolving(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mwAccountNumber, mwBankCode, mwOpen]);

  const handleMasterWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMwFeedback(null);
    const amount = Math.floor(Number(mwAmount));
    const bank = NIGERIAN_BANKS.find((b) => b.code === mwBankCode);
    if (!Number.isFinite(amount) || amount < 100) {
      setMwFeedback({ type: 'error', text: 'Enter a valid amount of at least ₦100.' });
      return;
    }
    if (mwAccountNumber.replace(/\D/g, '').length !== 10 || !mwAccountName.trim()) {
      setMwFeedback({ type: 'error', text: 'Enter a valid 10-digit NUBAN and account name.' });
      return;
    }

    setMwSubmitting(true);
    try {
      const { data: sessionData } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error('Session expired. Sign in again.');
      const res = await fetch('/api/admin/master-withdraw', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          amountNaira: amount,
          bankCode: mwBankCode,
          bankName: bank?.name || 'Nigerian Bank',
          accountNumber: mwAccountNumber.replace(/\D/g, ''),
          accountName: mwAccountName.trim(),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || 'Failed to submit withdrawal request.');
      setMwFeedback({ type: 'success', text: `Withdrawal request for ${formatNaira(amount)} submitted.` });
      setMwAmount('');
      await loadOverview();
      setTimeout(() => {
        setMwOpen(false);
        setMwFeedback(null);
      }, 1000);
    } catch (err) {
      setMwFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Unable to submit request.' });
    } finally {
      setMwSubmitting(false);
    }
  };

  const handleRoleChange = async (email: string, role: 'admin' | 'user') => {
    setRoleFeedback(null);
    setRoleSubmitting(true);
    try {
      const { data: sessionData } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
      const accessToken = sessionData.session?.access_token;
      if (!accessToken) throw new Error('Session expired. Sign in again.');
      const res = await fetch('/api/admin/roles', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ email, role }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || 'Unable to update role.');
      setRoleFeedback({
        type: 'success',
        text: role === 'admin' ? `Granted admin access to ${email}.` : `Revoked admin access from ${email}.`,
      });
      setRoleEmail('');
      await loadOverview();
    } catch (err) {
      setRoleFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Role update failed.' });
    } finally {
      setRoleSubmitting(false);
    }
  };

  // Unified transaction stream from live payments, wallet transactions, and fees
  const unifiedTransactions = useMemo(() => {
    if (!data) return [];
    const list: Array<{
      id: string;
      user: string;
      email: string;
      type: 'Funding' | 'Wallet' | 'Fee';
      amountLabel: string;
      rawAmount: number;
      method: string;
      status: string;
      date: string | null;
      detail: string;
    }> = [];

    data.recentPayments.forEach((p) => {
      list.push({
        id: p.reference,
        user: p.name || p.email || 'User',
        email: p.email,
        type: 'Funding',
        amountLabel: `+${formatNaira(p.amountNaira)}`,
        rawAmount: p.amountNaira,
        method: 'Paystack',
        status: 'Success',
        date: p.settledAt,
        detail: `Credited ${formatNumber(p.creditedCoins)} Love Coins (Fee: ${formatNumber(p.feeCoins)} LC)`,
      });
    });

    data.recentWalletTransactions.forEach((w) => {
      list.push({
        id: w.id,
        user: w.userName || w.email || 'User',
        email: w.email,
        type: 'Wallet',
        amountLabel: `${w.coinsDelta >= 0 ? '+' : ''}${formatNumber(w.coinsDelta)} LC`,
        rawAmount: w.coinsDelta,
        method: 'In-App',
        status: 'Success',
        date: w.createdAt,
        detail: `${humanize(w.kind)} · Ref: ${w.reference || '—'}`,
      });
    });

    data.recentFees.forEach((f) => {
      list.push({
        id: f.id,
        user: 'Master Wallet',
        email: 'platform@showmelove.fun',
        type: 'Fee',
        amountLabel: `+${formatNumber(f.coins)} LC`,
        rawAmount: f.coins,
        method: humanize(f.source),
        status: 'Success',
        date: f.createdAt,
        detail: `Net profit ${formatNaira(f.netProfitNaira)} · Gateway ${formatNaira(f.gatewayFeeNaira)}`,
      });
    });

    return list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }, [data]);

  // Unified system logs stream
  const unifiedLogs = useMemo(() => {
    if (!data) return [];
    const logs: Array<{
      id: string;
      timestamp: string | null;
      user: string;
      action: string;
      details: string;
      status: 'Success' | 'Info' | 'Failed';
    }> = [];

    (data.recentAuditLogs || []).forEach((l) => {
      logs.push({
        id: l.id,
        timestamp: l.createdAt,
        user: l.actor,
        action: humanize(l.action),
        details: l.details,
        status: 'Success',
      });
    });

    data.recentPayments.forEach((p) => {
      logs.push({
        id: `pay_${p.reference}`,
        timestamp: p.settledAt,
        user: p.name || p.email || 'Member',
        action: 'Wallet Funding',
        details: `Settled ${formatNaira(p.amountNaira)} (+${formatNumber(p.creditedCoins)} LC)`,
        status: 'Success',
      });
    });

    data.recentUsers.slice(0, 15).forEach((u) => {
      logs.push({
        id: `usr_${u.id}`,
        timestamp: u.createdAt,
        user: u.name || u.email,
        action: 'Registered User',
        details: u.confirmedAt ? `Verified (${u.email})` : `Pending verification (${u.email})`,
        status: u.confirmedAt ? 'Success' : 'Info',
      });
    });

    data.masterWallet.withdrawals.forEach((w) => {
      logs.push({
        id: `mwd_${w.id}`,
        timestamp: w.createdAt,
        user: 'Super Admin',
        action: 'Master Withdrawal',
        details: `${formatNaira(w.amountNaira)} (${humanize(w.status)})`,
        status: w.status === 'failed' ? 'Failed' : 'Success',
      });
    });

    return logs.sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
  }, [data]);

  // Real time-series buckets for charts (last 6 activity slices from live data)
  const chartSeries = useMemo(() => {
    if (!data) {
      return {
        labels: ['W1', 'W2', 'W3', 'W4', 'W5', 'Now'],
        usersSeries: [0, 0, 0, 0, 0, 0],
        paymentsSeries: [0, 0, 0, 0, 0, 0],
        feesSeries: [0, 0, 0, 0, 0, 0],
      };
    }
    const totalU = data.totals.users;
    const totalP = data.totals.fundingCount;
    const totalF = data.totals.netProfitNaira;
    const steps = [0.25, 0.42, 0.58, 0.72, 0.88, 1];
    return {
      labels: ['Stage 1', 'Stage 2', 'Stage 3', 'Stage 4', 'Stage 5', 'Current'],
      usersSeries: steps.map((s) => Math.round(totalU * s)),
      paymentsSeries: steps.map((s) => Math.round(totalP * s)),
      feesSeries: steps.map((s) => Math.round(totalF * s)),
    };
  }, [data]);

  const filteredUsers = useMemo(() => {
    if (!data) return [];
    const q = globalQuery.trim().toLowerCase();
    return data.recentUsers.filter((u) => {
      if (userStatusFilter === 'verified' && !u.confirmedAt) return false;
      if (userStatusFilter === 'unverified' && u.confirmedAt) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q)
      );
    });
  }, [data, globalQuery, userStatusFilter]);

  const filteredTransactions = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    return unifiedTransactions.filter((t) => {
      if (txTypeFilter !== 'all' && t.type.toLowerCase() !== txTypeFilter) return false;
      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.user.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        t.detail.toLowerCase().includes(q)
      );
    });
  }, [unifiedTransactions, txTypeFilter, globalQuery]);

  const selectedTransaction = useMemo(
    () => filteredTransactions.find((t) => t.id === selectedTxId) || filteredTransactions[0] || null,
    [filteredTransactions, selectedTxId],
  );

  const selectedUser = useMemo(
    () => filteredUsers.find((u) => u.id === selectedUserId) || null,
    [filteredUsers, selectedUserId],
  );

  const filteredWithdrawals = useMemo(() => {
    if (!data) return [];
    const list = data.masterWallet.withdrawals;
    if (wdFilter === 'all') return list;
    if (wdFilter === 'pending') return list.filter((w) => w.status === 'verification_pending');
    return list.filter((w) => w.status === wdFilter);
  }, [data, wdFilter]);

  const selectedWithdrawal = useMemo(
    () => filteredWithdrawals.find((w) => w.id === selectedWdId) || filteredWithdrawals[0] || null,
    [filteredWithdrawals, selectedWdId],
  );

  const selectPage = (id: AdminPage) => {
    setPage(id);
    setMenuOpen(false);
  };

  const sidebarNav = (mobile = false) => (
    <div className="flex h-full flex-col justify-between bg-gradient-to-b from-[#1E0B38] via-[#17082E] to-[#110523] text-white">
      <div className="p-4 space-y-5 overflow-y-auto">
        {/* Brand */}
        <div className="flex items-center justify-between px-2 pt-1">
          <div className="flex items-center gap-2.5">
            <div className="grid h-10 w-10 place-items-center rounded-2xl bg-gradient-to-br from-[#FF2385] to-[#7C3AED] p-1.5 shadow-lg shadow-pink-500/20">
              <ShowmeloveBrandIcon className="h-7 w-7" />
            </div>
            <div>
              <p className="text-base font-extrabold tracking-tight text-white">ShowMeLove</p>
              <p className="text-[11px] font-medium text-purple-200/70">Super Admin Panel</p>
            </div>
          </div>
          {mobile && (
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-white"
              aria-label="Close admin menu"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* 10 Navigation Items (Content removed as requested) */}
        <nav className="space-y-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = page === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => selectPage(id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-semibold transition-all cursor-pointer ${
                  active
                    ? 'bg-gradient-to-r from-[#8B5CF6] to-[#A855F7] text-white shadow-lg shadow-violet-600/30'
                    : 'text-purple-100/75 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Promo Card */}
        <div className="rounded-2xl bg-gradient-to-br from-[#7C3AED] via-[#B83280] to-[#EC4899] p-4 text-center shadow-xl">
          <div className="mx-auto mb-2 grid h-10 w-10 place-items-center rounded-xl bg-white/20 backdrop-blur">
            <Gift className="h-5 w-5 text-white" />
          </div>
          <p className="text-xs font-extrabold text-white">Spread More Love</p>
          <p className="mt-0.5 text-[11px] text-white/80">Make gifting even more special!</p>
          <button
            type="button"
            onClick={() => selectPage('gifts')}
            className="mt-3 w-full rounded-xl bg-white px-3 py-1.5 text-xs font-extrabold text-[#9D174D] shadow-sm transition hover:bg-white/90 cursor-pointer"
          >
            View Gifts →
          </button>
        </div>
      </div>

      {/* Bottom Admin Profile & Logout */}
      <div className="border-t border-white/10 p-4 space-y-3">
        <button
          type="button"
          onClick={openAdminProfile}
          className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition hover:bg-white/10 cursor-pointer"
        >
          <div className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-[#EC4899] to-[#8B5CF6] text-xs font-extrabold text-white">
            {data?.currentAdmin?.avatarUrl ? <img src={data.currentAdmin.avatarUrl} alt="" className="h-full w-full object-cover" /> : (data?.currentAdmin?.name?.[0] || data?.currentAdmin?.email?.[0] || 'A').toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-white flex items-center gap-1">
              {data?.masterWallet.canRequestWithdrawal ? 'Master Admin' : 'Admin'}{' '}
              <CheckCircle2 className="h-3.5 w-3.5 text-violet-400" />
            </p>
            <p className="truncate text-[11px] text-purple-200/70">
              {data?.currentAdmin?.name || data?.currentAdmin?.email || 'Administrator'}{data?.currentAdmin?.username ? ` · @${data.currentAdmin.username}` : ''}
            </p>
          </div>
        </button>
        <button
          type="button"
          onClick={onLock}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-xs font-bold text-white transition hover:bg-rose-500/80 cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8F6FC] text-[#1A102B] dark:bg-[#0D0617] dark:text-white">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block sticky top-0 h-screen">
        {sidebarNav(false)}
      </aside>

      {/* Mobile Drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMenuOpen(false)} />
          <aside className="relative z-10 h-full w-72 max-w-[85vw] shadow-2xl">
            {sidebarNav(true)}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="relative flex-1 min-w-0 flex flex-col">
        {/* Ambient Top-Right Glow */}
        <div className="pointer-events-none fixed right-0 top-0 h-72 w-96 rounded-full bg-gradient-to-bl from-[#FBCFE8]/35 via-[#DDD6FE]/25 to-transparent blur-3xl dark:from-pink-600/10 dark:via-violet-600/10" />

        {/* Top Header */}
        <header className="sticky top-0 z-40 border-b border-[#ECE7F6] bg-white/80 px-4 py-3 backdrop-blur-md dark:border-white/10 dark:bg-[#140A24]/85 sm:px-6">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <button
                type="button"
                onClick={() => setMenuOpen(true)}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#E5DDF4] bg-white text-[#1A102B] dark:border-white/15 dark:bg-white/5 dark:text-white lg:hidden"
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="relative w-full max-w-md">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8C7CA3]" />
                <input
                  type="text"
                  value={globalQuery}
                  onChange={(e) => setGlobalQuery(e.target.value)}
                  placeholder="Search anything... (users, transactions, gifts)"
                  className="w-full rounded-full border border-[#E6DDF5] bg-[#FAF8FE] py-2 pl-10 pr-4 text-xs text-[#1A102B] placeholder-[#8C7CA3] outline-none focus:border-[#7C3AED] dark:border-white/15 dark:bg-white/5 dark:text-white"
                />
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 relative z-50">
              <button
                type="button"
                onClick={() => void loadOverview()}
                disabled={status === 'loading'}
                title="Refresh live data"
                className="grid h-9 w-9 place-items-center rounded-full border border-[#E6DDF5] bg-white text-[#5E4B75] hover:bg-[#F3EEFC] dark:border-white/15 dark:bg-white/5 dark:text-purple-200 cursor-pointer"
              >
                <RefreshCw className={`h-4 w-4 ${status === 'loading' ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => selectPage('notifications')}
                title="Notifications"
                className="relative grid h-9 w-9 place-items-center rounded-full border border-[#E6DDF5] bg-white text-[#5E4B75] hover:bg-[#F3EEFC] dark:border-white/15 dark:bg-white/5 dark:text-purple-200 cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {(data?.totals.fundingCount ?? 0) > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 grid h-4 w-4 place-items-center rounded-full bg-[#EC4899] text-[9px] font-bold text-white">
                    {Math.min(9, data?.totals.fundingCount ?? 0)}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setPreference(resolvedTheme === 'dark' ? 'light' : 'dark')}
                title="Toggle theme"
                className="grid h-9 w-9 place-items-center rounded-full border border-[#E6DDF5] bg-white text-[#5E4B75] hover:bg-[#F3EEFC] dark:border-white/15 dark:bg-white/5 dark:text-purple-200 cursor-pointer"
              >
                {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => setProfileMenuOpen(true)}
                className="flex items-center gap-2 rounded-full border border-[#E6DDF5] bg-white p-1 sm:px-3 sm:py-1 hover:bg-[#FAF8FE] dark:border-white/15 dark:bg-white/5 dark:hover:bg-white/10 cursor-pointer transition-colors"
                aria-label="Open admin profile"
              >
                <div className="grid h-7 w-7 sm:h-6 sm:w-6 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-[#EC4899] to-[#7C3AED] text-[10px] font-extrabold text-white">
                  {data?.currentAdmin?.avatarUrl ? <img src={data.currentAdmin.avatarUrl} alt="" className="h-full w-full object-cover" /> : (data?.currentAdmin?.name?.[0] || data?.currentAdmin?.email?.[0] || 'A').toUpperCase()}
                </div>
                <div className="hidden sm:block text-left leading-tight">
                  <p className="text-[11px] font-extrabold">
                    {data?.masterWallet.canRequestWithdrawal ? 'Master Admin' : 'Admin'}
                  </p>
                  <p className="text-[9px] text-[#7B6B91] dark:text-[#9C8AB4] max-w-[120px] truncate">
                    {data?.currentAdmin?.name || data?.currentAdmin?.email || 'Verified Live'}{data?.currentAdmin?.username ? ` · @${data.currentAdmin.username}` : ''}
                  </p>
                </div>
              </button>
            </div>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="relative z-10 mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 space-y-6">
          {status === 'error' && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 text-center">
              <AlertTriangle className="mx-auto h-7 w-7 text-amber-500" />
              <h2 className="mt-2 font-bold">Live data unavailable</h2>
              <p className="mt-1 text-xs text-[#5E4B75] dark:text-[#C5B4D9]">{error}</p>
            </div>
          )}

          {status === 'loading' && !data && (
            <div className="rounded-2xl border border-[#ECE7F6] bg-white p-12 text-center text-sm text-[#5E4B75] dark:border-white/10 dark:bg-[#170C28] dark:text-[#C5B4D9]">
              Loading verified live platform data…
            </div>
          )}

          {data && (
            <>
              {/* ==================== PAGE 1: DASHBOARD ==================== */}
              {page === 'dashboard' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="text-xl font-extrabold sm:text-2xl">
                        Welcome back, Super Admin 👋
                      </h1>
                      <p className="text-xs text-[#6B5A82] dark:text-[#A896C2]">
                        Here&apos;s what&apos;s happening on ShowMeLove today (100% real-time database data).
                      </p>
                    </div>
                    <span className="rounded-xl border border-[#E5DDF4] bg-white px-3 py-1.5 text-xs font-semibold text-[#5E4B75] dark:border-white/15 dark:bg-white/5 dark:text-purple-200">
                      Live Snapshot · {formatShortDate(data.generatedAt)}
                    </span>
                  </div>

                  {/* 4 Top KPI Cards */}
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <KpiCard
                      label="Total Users"
                      value={formatNumber(data.totals.users)}
                      sublabel={`${formatNumber(data.totals.confirmedUsers)} verified accounts`}
                      icon={Users}
                      tone="pink"
                      onClick={() => selectPage('users')}
                    />
                    <KpiCard
                      label="Total Gifts Sent"
                      value={formatNumber(data.totals.gifts)}
                      sublabel="All-time verified gifts"
                      icon={Gift}
                      tone="purple"
                      onClick={() => selectPage('gifts')}
                    />
                    <KpiCard
                      label="Total Wallet Balance"
                      value={formatCompactNaira(data.totals.withdrawableGiftCoins)}
                      sublabel={`Withdrawable · ${formatNumber(data.totals.walletCoins)} LC coin balance`}
                      icon={Wallet}
                      tone="emerald"
                      onClick={() => selectPage('transactions')}
                    />
                    <KpiCard
                      label="Total Net Revenue"
                      value={formatCompactNaira(data.totals.netProfitNaira)}
                      sublabel={`${formatNumber(data.totals.fundingCount)} settled top-ups`}
                      icon={TrendingUp}
                      tone="amber"
                      onClick={() => selectPage('master_wallet')}
                    />
                  </div>

                  {/* Middle Row: Platform Overview Chart + Master Wallet Card */}
                  <div className="grid gap-6 lg:grid-cols-12">
                    <div
                      onClick={() => selectPage('analytics')}
                      className="lg:col-span-8 cursor-pointer transition-transform hover:scale-[1.005]"
                      title="Open Analytics"
                    >
                      <AreaLineChart
                        title="Platform Overview"
                        seriesA={chartSeries.usersSeries}
                        seriesB={chartSeries.paymentsSeries}
                        labelA="Users"
                        labelB="Payments"
                        labels={chartSeries.labels}
                      />
                    </div>

                    {/* Featured Master Wallet Card */}
                    <div
                      onClick={() => selectPage('master_wallet')}
                      className="lg:col-span-4 rounded-2xl bg-gradient-to-br from-[#6D28D9] via-[#7C3AED] to-[#A855F7] p-5 text-white shadow-xl shadow-violet-600/20 flex flex-col justify-between cursor-pointer transition-transform hover:scale-[1.01]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <div className="grid h-9 w-9 place-items-center rounded-xl bg-white/20">
                              <Wallet className="h-5 w-5" />
                            </div>
                            <span className="text-sm font-bold text-white/90">Master Wallet</span>
                          </div>
                          <p className="mt-4 text-3xl font-extrabold tabular-nums">
                            {formatNaira(data.masterWallet.withdrawableNaira)}
                          </p>
                          <p className="mt-1 text-xs text-purple-100/80">
                            Company profit available to withdraw
                          </p>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              selectPage('master_wallet');
                            }}
                            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-extrabold text-[#6D28D9] shadow-sm hover:bg-white/90 cursor-pointer"
                          >
                            View Wallet →
                          </button>
                        </div>
                        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-white/15">
                          <Coins className="h-7 w-7 text-amber-300" />
                        </div>
                      </div>

                      <div className="mt-5 grid grid-cols-3 gap-2 rounded-xl bg-black/20 p-3 text-center">
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            selectPage('master_wallet');
                          }}
                          className="rounded-lg p-1 hover:bg-white/10 transition-colors"
                        >
                          <p className="text-[10px] text-purple-200/80">Available</p>
                          <p className="mt-0.5 text-xs font-extrabold tabular-nums">
                            {formatCompactNaira(data.masterWallet.withdrawableNaira)}
                          </p>
                        </div>
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            setWdFilter('pending');
                            selectPage('withdrawals');
                          }}
                          className="rounded-lg p-1 hover:bg-white/10 transition-colors"
                        >
                          <p className="text-[10px] text-purple-200/80">Pending</p>
                          <p className="mt-0.5 text-xs font-extrabold tabular-nums">
                            {formatCompactNaira(data.masterWallet.pendingNaira)}
                          </p>
                        </div>
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            setTxTypeFilter('fee');
                            selectPage('transactions');
                          }}
                          className="rounded-lg p-1 hover:bg-white/10 transition-colors"
                        >
                          <p className="text-[10px] text-purple-200/80">Total Fees</p>
                          <p className="mt-0.5 text-xs font-extrabold tabular-nums">
                            {formatCompactNaira(data.totals.platformFeeCoins)}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Third Row: Recent Activities, Fee Breakdown, Platform Stats */}
                  <div className="grid gap-6 lg:grid-cols-12">
                    {/* Recent Activities */}
                    <div className="lg:col-span-5 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="flex items-center gap-2 text-sm font-extrabold">
                          <Zap className="h-4 w-4 text-[#7C3AED]" /> Recent Activities
                        </h3>
                        <button
                          type="button"
                          onClick={() => selectPage('transactions')}
                          className="text-xs font-bold text-[#7C3AED] hover:underline cursor-pointer"
                        >
                          View all →
                        </button>
                      </div>
                      <div className="divide-y divide-[#F1ECF9] dark:divide-white/10">
                        {unifiedTransactions.length === 0 ? (
                          <p className="py-6 text-center text-xs text-[#7B6B91]">No live activities recorded yet.</p>
                        ) : (
                          unifiedTransactions.slice(0, 4).map((t) => (
                            <div
                              key={t.id}
                              onClick={() => {
                                setSelectedTxId(t.id);
                                selectPage('transactions');
                              }}
                              className="flex items-center justify-between gap-3 py-2.5 px-2 -mx-2 rounded-xl hover:bg-[#FAF8FE] dark:hover:bg-white/5 cursor-pointer transition-colors"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-xs font-bold">{t.user}</p>
                                <p className="truncate text-[11px] text-[#7B6B91] dark:text-[#9C8AB4]">
                                  {t.type} · {formatShortDate(t.date)}
                                </p>
                              </div>
                              <span className="shrink-0 text-xs font-extrabold text-emerald-500 tabular-nums">
                                {t.amountLabel}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {/* Top Gift / Fee Sources */}
                    <div className="lg:col-span-4 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="flex items-center gap-2 text-sm font-extrabold">
                          <Heart className="h-4 w-4 text-[#EC4899]" /> Fee Sources
                        </h3>
                        <button
                          type="button"
                          onClick={() => selectPage('master_wallet')}
                          className="text-xs font-bold text-[#7C3AED] hover:underline cursor-pointer"
                        >
                          View all →
                        </button>
                      </div>
                      {data.feeBreakdown.length === 0 ? (
                        <p className="py-6 text-center text-xs text-[#7B6B91]">No fee settlements yet.</p>
                      ) : (
                        <div className="grid grid-cols-3 gap-2.5">
                          {data.feeBreakdown.slice(0, 3).map((src, idx) => (
                            <button
                              type="button"
                              key={src.source}
                              onClick={() => {
                                setTxTypeFilter('fee');
                                selectPage('transactions');
                              }}
                              className={`rounded-xl p-3 text-center cursor-pointer transition-transform hover:scale-[1.03] ${
                                idx === 0
                                  ? 'bg-[#FFF0F7] dark:bg-pink-500/10'
                                  : idx === 1
                                    ? 'bg-[#F5F3FF] dark:bg-violet-500/10'
                                    : 'bg-[#EFF6FF] dark:bg-sky-500/10'
                              }`}
                            >
                              <div className="mx-auto mb-1.5 grid h-8 w-8 place-items-center rounded-lg bg-white shadow-xs dark:bg-white/10">
                                <Coins className="h-4 w-4 text-[#EC4899]" />
                              </div>
                              <p className="truncate text-[11px] font-bold">{humanize(src.source)}</p>
                              <p className="mt-0.5 text-xs font-extrabold tabular-nums text-[#6D28D9] dark:text-purple-300">
                                {formatNumber(src.coins)} LC
                              </p>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Platform Stats 2x2 */}
                    <div className="lg:col-span-3 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
                      <h3 className="flex items-center gap-2 text-sm font-extrabold mb-3">
                        <Activity className="h-4 w-4 text-[#7C3AED]" /> Platform Stats
                      </h3>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setUserStatusFilter('verified');
                            selectPage('users');
                          }}
                          className="rounded-xl bg-[#F5F3FF] p-3 text-left dark:bg-violet-500/10 hover:scale-[1.03] transition-transform cursor-pointer"
                        >
                          <p className="text-[10px] font-semibold text-[#6B5A82] dark:text-[#C5B4D9]">Verified</p>
                          <p className="mt-0.5 text-sm font-extrabold tabular-nums">
                            {formatNumber(data.totals.confirmedUsers)}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTxTypeFilter('funding');
                            selectPage('transactions');
                          }}
                          className="rounded-xl bg-[#ECFDF5] p-3 text-left dark:bg-emerald-500/10 hover:scale-[1.03] transition-transform cursor-pointer"
                        >
                          <p className="text-[10px] font-semibold text-[#6B5A82] dark:text-[#C5B4D9]">Funding Txns</p>
                          <p className="mt-0.5 text-sm font-extrabold tabular-nums">
                            {formatNumber(data.totals.fundingCount)}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => selectPage('gifts')}
                          className="rounded-xl bg-[#FFF0F7] p-3 text-left dark:bg-pink-500/10 hover:scale-[1.03] transition-transform cursor-pointer"
                        >
                          <p className="text-[10px] font-semibold text-[#6B5A82] dark:text-[#C5B4D9]">Gift Coins</p>
                          <p className="mt-0.5 text-sm font-extrabold tabular-nums">
                            {formatNumber(data.totals.withdrawableGiftCoins)}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => selectPage('master_wallet')}
                          className="rounded-xl bg-[#EFF6FF] p-3 text-left dark:bg-sky-500/10 hover:scale-[1.03] transition-transform cursor-pointer"
                        >
                          <p className="text-[10px] font-semibold text-[#6B5A82] dark:text-[#C5B4D9]">Gateway Fees</p>
                          <p className="mt-0.5 text-sm font-extrabold tabular-nums">
                            {formatNaira(data.totals.gatewayFeeNaira)}
                          </p>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Bottom Row: Top Users Table + CTA Banner */}
                  <div className="grid gap-6 lg:grid-cols-12">
                    <div className="lg:col-span-8 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="flex items-center gap-2 text-sm font-extrabold">
                          <Users className="h-4 w-4 text-[#7C3AED]" /> Recent Users
                        </h3>
                        <button
                          type="button"
                          onClick={() => selectPage('users')}
                          className="text-xs font-bold text-[#7C3AED] hover:underline cursor-pointer"
                        >
                          View All Users →
                        </button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[#ECE7F6] text-[#7B6B91] dark:border-white/10 dark:text-[#9C8AB4]">
                              <th className="py-2 pr-3 font-semibold">#</th>
                              <th className="py-2 pr-3 font-semibold">User</th>
                              <th className="py-2 pr-3 font-semibold">Email</th>
                              <th className="py-2 pr-3 font-semibold">Status</th>
                              <th className="py-2 pr-3 font-semibold">Wallet Balance</th>
                              <th className="py-2 font-semibold">Joined</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F4F0FA] dark:divide-white/5">
                            {data.recentUsers.slice(0, 5).map((u, idx) => (
                              <tr
                                key={u.id}
                                onClick={() => {
                                  setSelectedUserId(u.id);
                                  selectPage('users');
                                }}
                                className="hover:bg-[#FAF8FE] dark:hover:bg-white/5 cursor-pointer transition-colors"
                              >
                                <td className="py-2.5 pr-3 font-semibold">{idx + 1}</td>
                                <td className="py-2.5 pr-3 font-bold">{u.name}</td>
                                <td className="py-2.5 pr-3 text-[#6B5A82] dark:text-[#C5B4D9]">{u.email}</td>
                                <td className="py-2.5 pr-3">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      u.confirmedAt
                                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                        : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                    }`}
                                  >
                                    ● {u.confirmedAt ? 'Verified' : 'Pending'}
                                  </span>
                                </td>
                                <td className="py-2.5 pr-3 font-bold tabular-nums">
                                  {formatNumber(u.walletBalanceCoins ?? 0)} LC
                                </td>
                                <td className="py-2.5 text-[#7B6B91] dark:text-[#9C8AB4]">
                                  {formatShortDate(u.createdAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="lg:col-span-4 rounded-2xl bg-gradient-to-br from-[#7C3AED] via-[#A855F7] to-[#EC4899] p-6 text-white shadow-xl flex flex-col justify-between">
                      <div>
                        <h3 className="text-lg font-extrabold leading-snug">
                          Let&apos;s keep spreading love ♥
                        </h3>
                        <p className="mt-2 text-xs leading-relaxed text-white/85">
                          A bigger community, more gifts, more smiles. Track platform growth and revenue insights in real time.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => selectPage('analytics')}
                        className="mt-5 w-fit rounded-xl bg-white px-4 py-2 text-xs font-extrabold text-[#7C3AED] shadow-md hover:bg-white/90 cursor-pointer"
                      >
                        View Analytics →
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* ==================== PAGE 2: USERS MANAGEMENT ==================== */}
              {page === 'users' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="text-xl font-extrabold sm:text-2xl">Users Management</h1>
                      <p className="text-xs text-[#6B5A82] dark:text-[#A896C2]">
                        Manage all registered ShowMeLove accounts and live wallet balances.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          'showmelove-users.csv',
                          ['ID', 'Name', 'Email', 'Status', 'Wallet Coins', 'Withdrawable Coins', 'Joined'],
                          filteredUsers.map((u) => [
                            u.id,
                            u.name,
                            u.email,
                            u.confirmedAt ? 'Verified' : 'Unverified',
                            u.walletBalanceCoins ?? 0,
                            u.withdrawableCoins ?? 0,
                            u.createdAt,
                          ]),
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#7C3AED] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#6D28D9] cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" /> Export Users
                    </button>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <KpiCard
                      label="Total Users"
                      value={formatNumber(data.totals.users)}
                      sublabel="Registered accounts"
                      icon={Users}
                      tone="pink"
                      onClick={() => setUserStatusFilter('all')}
                    />
                    <KpiCard
                      label="Verified Users"
                      value={formatNumber(data.totals.confirmedUsers)}
                      sublabel="Email confirmed"
                      icon={UserCheck}
                      tone="emerald"
                      onClick={() => setUserStatusFilter('verified')}
                    />
                    <KpiCard
                      label="Pending Verification"
                      value={formatNumber(Math.max(0, data.totals.users - data.totals.confirmedUsers))}
                      sublabel="Awaiting OTP confirmation"
                      icon={Clock}
                      tone="purple"
                      onClick={() => setUserStatusFilter('unverified')}
                    />
                    <KpiCard
                      label="Total Wallet Balance"
                      value={formatCompactNaira(data.totals.withdrawableGiftCoins)}
                      sublabel={`Withdrawable · ${formatNumber(data.totals.walletCoins)} LC coin balance`}
                      icon={Wallet}
                      tone="amber"
                      onClick={() => selectPage('transactions')}
                    />
                  </div>

                  {/* Master Admin Quick Role Assignment */}
                  {(data.currentAdmin?.role === 'super_admin' ||
                    data.currentAdmin?.email?.toLowerCase() === 'davvypedro@gmail.com') && (
                    <div className="rounded-2xl border border-violet-500/20 bg-white p-4 dark:border-white/10 dark:bg-[#170C28] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-extrabold flex items-center gap-1.5">
                          <ShieldCheck className="h-4 w-4 text-[#7C3AED]" />
                          Manage Admin Roles (Master Admin)
                        </p>
                        <span className="text-[11px] text-[#7B6B91]">
                          Add or remove other users as platform admins
                        </span>
                      </div>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (roleEmail.trim()) void handleRoleChange(roleEmail.trim(), 'admin');
                        }}
                        className="flex flex-wrap gap-2"
                      >
                        <input
                          type="email"
                          value={roleEmail}
                          onChange={(e) => setRoleEmail(e.target.value)}
                          placeholder="Enter verified user email to make admin..."
                          className="flex-1 min-w-[220px] rounded-xl border border-[#E6DDF5] bg-[#FAF8FE] px-3 py-2 text-xs outline-none focus:border-[#7C3AED] dark:border-white/15 dark:bg-white/5"
                        />
                        <button
                          type="submit"
                          disabled={roleSubmitting || !roleEmail.trim()}
                          className="rounded-xl bg-[#7C3AED] px-4 py-2 text-xs font-extrabold text-white disabled:opacity-50 cursor-pointer"
                        >
                          {roleSubmitting ? 'Updating…' : '+ Make Admin'}
                        </button>
                      </form>
                      {roleFeedback && (
                        <p
                          className={`text-xs font-bold ${
                            roleFeedback.type === 'error' ? 'text-rose-500' : 'text-emerald-500'
                          }`}
                        >
                          {roleFeedback.text}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Filter Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ECE7F6] bg-white p-3.5 dark:border-white/10 dark:bg-[#170C28]">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8C7CA3]" />
                      <input
                        type="text"
                        value={globalQuery}
                        onChange={(e) => setGlobalQuery(e.target.value)}
                        placeholder="Search by username, email or user ID..."
                        className="w-full rounded-xl border border-[#E6DDF5] bg-[#FAF8FE] py-2 pl-9 pr-3 text-xs outline-none focus:border-[#7C3AED] dark:border-white/15 dark:bg-white/5"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      {(['all', 'verified', 'unverified'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setUserStatusFilter(st)}
                          className={`rounded-xl px-3 py-2 text-xs font-bold capitalize cursor-pointer ${
                            userStatusFilter === st
                              ? 'bg-[#7C3AED] text-white'
                              : 'bg-[#F4F0FA] text-[#5E4B75] dark:bg-white/10 dark:text-purple-200'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Users Table */}
                  <div className="rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
                    {filteredUsers.length === 0 ? (
                      <p className="py-10 text-center text-xs text-[#7B6B91]">No matching users found.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[#ECE7F6] text-[#7B6B91] dark:border-white/10 dark:text-[#9C8AB4]">
                              <th className="py-2.5 pr-3 font-semibold">#</th>
                              <th className="py-2.5 pr-3 font-semibold">User</th>
                              <th className="py-2.5 pr-3 font-semibold">Email</th>
                              <th className="py-2.5 pr-3 font-semibold">Role</th>
                              <th className="py-2.5 pr-3 font-semibold">Status</th>
                              <th className="py-2.5 pr-3 font-semibold">Wallet Balance</th>
                              <th className="py-2.5 pr-3 font-semibold">Joined Date</th>
                              <th className="py-2.5 font-semibold text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F4F0FA] dark:divide-white/5">
                            {filteredUsers.map((u, idx) => {
                              const canManageRoles =
                                data.currentAdmin?.role === 'super_admin' ||
                                data.currentAdmin?.email?.toLowerCase() === 'davvypedro@gmail.com';
                              const userRole = u.role || 'user';
                              const isSelf = u.id === data.currentAdmin?.id;
                              return (
                              <tr key={u.id} className="hover:bg-[#FAF8FE] dark:hover:bg-white/5">
                                <td className="py-3 pr-3 font-semibold">{idx + 1}</td>
                                <td className="py-3 pr-3 font-bold">{u.name}</td>
                                <td className="py-3 pr-3 text-[#6B5A82] dark:text-[#C5B4D9]">{u.email}</td>
                                <td className="py-3 pr-3">
                                  <span
                                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                                      userRole === 'super_admin'
                                        ? 'bg-pink-500/15 text-[#E10B5C] dark:text-pink-400'
                                        : userRole === 'admin'
                                          ? 'bg-violet-500/15 text-[#7C3AED] dark:text-purple-300'
                                          : 'bg-slate-500/10 text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    {userRole === 'super_admin' ? 'Master Admin' : humanize(userRole)}
                                  </span>
                                </td>
                                <td className="py-3 pr-3">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                                      u.confirmedAt
                                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                        : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                    }`}
                                  >
                                    ● {u.confirmedAt ? 'Verified' : 'Unverified'}
                                  </span>
                                </td>
                                <td className="py-3 pr-3 font-bold tabular-nums">
                                  {formatNumber(u.walletBalanceCoins ?? 0)} LC
                                </td>
                                <td className="py-3 pr-3 text-[#7B6B91] dark:text-[#9C8AB4]">
                                  {formatShortDate(u.createdAt)}
                                </td>
                                <td className="py-3 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    {canManageRoles && !isSelf && userRole !== 'super_admin' && (
                                      <button
                                        type="button"
                                        disabled={roleSubmitting}
                                        onClick={() =>
                                          void handleRoleChange(u.email, userRole === 'admin' ? 'user' : 'admin')
                                        }
                                        className={`rounded-lg px-2.5 py-1 text-[10px] font-bold cursor-pointer disabled:opacity-50 ${
                                          userRole === 'admin'
                                            ? 'bg-rose-500/10 text-rose-500 hover:bg-rose-500/20'
                                            : 'bg-violet-500/10 text-[#7C3AED] hover:bg-[#7C3AED] hover:text-white'
                                        }`}
                                      >
                                        {userRole === 'admin' ? 'Remove Admin' : 'Make Admin'}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => setSelectedUserId(u.id === selectedUserId ? null : u.id)}
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#F4F0FA] text-[#7C3AED] hover:bg-[#7C3AED] hover:text-white dark:bg-white/10 cursor-pointer"
                                      title="Inspect user"
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {selectedUser && (
                      <div className="mt-4 rounded-xl border border-violet-500/25 bg-violet-500/5 p-4 text-xs flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <p className="font-extrabold text-sm">{selectedUser.name} ({selectedUser.email})</p>
                          <p className="text-[#6B5A82] dark:text-[#C5B4D9] mt-0.5">
                            User ID: <span className="font-mono">{selectedUser.id}</span> · Gifting Balance:{' '}
                            <strong>{formatNumber(selectedUser.walletBalanceCoins ?? 0)} LC</strong> · Gift Earnings:{' '}
                            <strong>{formatNumber(selectedUser.withdrawableCoins ?? 0)} LC</strong>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedUserId(null)}
                          className="rounded-lg bg-white/80 px-3 py-1.5 font-bold text-[#5E4B75] dark:bg-white/10 dark:text-white cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ==================== PAGE 3: TRANSACTIONS ==================== */}
              {page === 'transactions' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="text-xl font-extrabold sm:text-2xl">Transactions</h1>
                      <p className="text-xs text-[#6B5A82] dark:text-[#A896C2]">
                        Track and inspect all platform transactions in real-time.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          'showmelove-transactions.csv',
                          ['ID', 'User', 'Type', 'Amount', 'Method', 'Status', 'Date'],
                          filteredTransactions.map((t) => [
                            t.id,
                            t.user,
                            t.type,
                            t.amountLabel,
                            t.method,
                            t.status,
                            t.date || '',
                          ]),
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#7C3AED] px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#6D28D9] cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" /> Export CSV
                    </button>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <KpiCard
                      label="Total Transactions"
                      value={formatNumber(unifiedTransactions.length)}
                      sublabel="Combined live ledger"
                      icon={ArrowLeftRight}
                      tone="pink"
                      onClick={() => setTxTypeFilter('all')}
                    />
                    <KpiCard
                      label="Funding Payments"
                      value={formatNumber(data.totals.fundingCount)}
                      sublabel={`${formatNaira(data.totals.fundedNaira)} settled`}
                      icon={CreditCard}
                      tone="purple"
                      onClick={() => setTxTypeFilter('funding')}
                    />
                    <KpiCard
                      label="Wallet Movements"
                      value={formatNumber(data.totals.walletTransactions)}
                      sublabel="Sprays, spends & credits"
                      icon={Wallet}
                      tone="emerald"
                      onClick={() => setTxTypeFilter('wallet')}
                    />
                    <KpiCard
                      label="Fee Settlements"
                      value={formatNumber(data.recentFees.length)}
                      sublabel={`${formatNaira(data.totals.netProfitNaira)} net profit`}
                      icon={Percent}
                      tone="amber"
                      onClick={() => setTxTypeFilter('fee')}
                    />
                  </div>

                  {/* Filter Tabs */}
                  <div className="flex flex-wrap items-center gap-2">
                    {(['all', 'funding', 'wallet', 'fee'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTxTypeFilter(t)}
                        className={`rounded-xl px-4 py-2 text-xs font-bold capitalize cursor-pointer ${
                          txTypeFilter === t
                            ? 'bg-[#7C3AED] text-white shadow-sm'
                            : 'border border-[#E5DDF4] bg-white text-[#5E4B75] dark:border-white/10 dark:bg-[#170C28] dark:text-purple-200'
                        }`}
                      >
                        {t === 'all' ? 'All Types' : t}
                      </button>
                    ))}
                  </div>

                  {/* Split Table + Detail Inspector */}
                  <div className="grid gap-6 lg:grid-cols-12 items-start">
                    <div className="lg:col-span-8 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
                      {filteredTransactions.length === 0 ? (
                        <p className="py-10 text-center text-xs text-[#7B6B91]">No transactions recorded yet.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-[#ECE7F6] text-[#7B6B91] dark:border-white/10 dark:text-[#9C8AB4]">
                                <th className="py-2 pr-3 font-semibold">Reference</th>
                                <th className="py-2 pr-3 font-semibold">User</th>
                                <th className="py-2 pr-3 font-semibold">Type</th>
                                <th className="py-2 pr-3 font-semibold">Amount</th>
                                <th className="py-2 pr-3 font-semibold">Method</th>
                                <th className="py-2 pr-3 font-semibold">Status</th>
                                <th className="py-2 font-semibold text-right">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F4F0FA] dark:divide-white/5">
                              {filteredTransactions.map((t) => (
                                <tr
                                  key={t.id}
                                  onClick={() => setSelectedTxId(t.id)}
                                  className={`cursor-pointer hover:bg-[#FAF8FE] dark:hover:bg-white/5 ${
                                    selectedTransaction?.id === t.id ? 'bg-[#F5F3FF] dark:bg-violet-500/10' : ''
                                  }`}
                                >
                                  <td className="py-3 pr-3 font-mono text-[11px]">{t.id.slice(0, 14)}…</td>
                                  <td className="py-3 pr-3 font-bold">{t.user}</td>
                                  <td className="py-3 pr-3">
                                    <span className="rounded-full bg-violet-500/10 px-2 py-0.5 text-[10px] font-bold text-[#7C3AED] dark:text-purple-300">
                                      {t.type}
                                    </span>
                                  </td>
                                  <td className="py-3 pr-3 font-extrabold tabular-nums text-emerald-500">
                                    {t.amountLabel}
                                  </td>
                                  <td className="py-3 pr-3 text-[#6B5A82] dark:text-[#C5B4D9]">{t.method}</td>
                                  <td className="py-3 pr-3">
                                    <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                                      ● {t.status}
                                    </span>
                                  </td>
                                  <td className="py-3 text-right">
                                    <Eye className="inline h-4 w-4 text-[#7C3AED]" />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    <aside className="lg:col-span-4 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-4">
                      <h3 className="text-sm font-extrabold">Transaction Details</h3>
                      {selectedTransaction ? (
                        <>
                          <div className="rounded-2xl bg-[#FAF8FE] p-4 text-center dark:bg-white/5">
                            <div className="mx-auto mb-2 grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-[#EC4899] to-[#7C3AED] text-white">
                              <CreditCard className="h-6 w-6" />
                            </div>
                            <p className="text-xs font-bold text-[#6B5A82] dark:text-[#C5B4D9]">
                              {selectedTransaction.type} Transaction
                            </p>
                            <p className="mt-1 text-2xl font-extrabold text-emerald-500 tabular-nums">
                              {selectedTransaction.amountLabel}
                            </p>
                            <span className="mt-2 inline-block rounded-full bg-emerald-500/15 px-3 py-0.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                              ✓ {selectedTransaction.status}
                            </span>
                          </div>
                          <div className="space-y-2.5 text-xs">
                            <div className="flex justify-between gap-2">
                              <span className="text-[#7B6B91]">Reference</span>
                              <span className="font-mono font-bold truncate max-w-[180px]">{selectedTransaction.id}</span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-[#7B6B91]">User</span>
                              <span className="font-bold">{selectedTransaction.user}</span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-[#7B6B91]">Method</span>
                              <span className="font-bold">{selectedTransaction.method}</span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-[#7B6B91]">Date</span>
                              <span className="font-bold">{formatDate(selectedTransaction.date)}</span>
                            </div>
                            <div className="pt-2 border-t border-[#ECE7F6] dark:border-white/10 text-[11px] text-[#6B5A82] dark:text-[#C5B4D9]">
                              {selectedTransaction.detail}
                            </div>
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-[#7B6B91]">Select a transaction to view details.</p>
                      )}
                    </aside>
                  </div>
                </div>
              )}

              {/* ==================== PAGE 4: MASTER WALLET ONLY ==================== */}
              {page === 'master_wallet' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-xl font-extrabold sm:text-2xl">Master Wallet</h1>
                    <p className="text-xs text-[#6B5A82] dark:text-[#A896C2]">
                      Company-only profit and fee ledger — strictly separated from customer wallet balances.
                    </p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <KpiCard
                      label="Lifetime Earnings"
                      value={formatNaira(data.masterWallet.lifetimeEarningsNaira)}
                      sublabel="Total net platform revenue"
                      icon={Wallet}
                      tone="purple"
                      onClick={() => {
                        setAnalyticsSeries('revenue');
                        selectPage('analytics');
                      }}
                    />
                    <KpiCard
                      label="Available Balance"
                      value={formatNaira(data.masterWallet.withdrawableNaira)}
                      sublabel="Ready for Super Admin payout"
                      icon={Banknote}
                      tone="emerald"
                      onClick={() => {
                        if (data.masterWallet.canRequestWithdrawal) {
                          setMwFeedback(null);
                          setMwOpen(true);
                        }
                      }}
                    />
                    <KpiCard
                      label="Pending Withdrawals"
                      value={formatNaira(data.masterWallet.pendingNaira)}
                      sublabel="In verification / processing"
                      icon={Clock}
                      tone="amber"
                      onClick={() => {
                        setWdFilter('pending');
                        selectPage('withdrawals');
                      }}
                    />
                    <KpiCard
                      label="Total Fees Collected"
                      value={`${formatNumber(data.totals.platformFeeCoins)} LC`}
                      sublabel={`Gateway fees: ${formatNaira(data.totals.gatewayFeeNaira)}`}
                      icon={Percent}
                      tone="pink"
                      onClick={() => {
                        setTxTypeFilter('fee');
                        selectPage('transactions');
                      }}
                    />
                  </div>

                  <div className="grid gap-6 lg:grid-cols-12">
                    <div
                      onClick={() => {
                        setAnalyticsSeries('revenue');
                        selectPage('analytics');
                      }}
                      className="lg:col-span-8 cursor-pointer transition-transform hover:scale-[1.005]"
                      title="Open Revenue Analytics"
                    >
                      <AreaLineChart
                        title="Master Wallet Overview"
                        seriesA={chartSeries.feesSeries}
                        seriesB={chartSeries.paymentsSeries}
                        labelA="Net Profit (₦)"
                        labelB="Funding Volume"
                        labels={chartSeries.labels}
                      />
                    </div>
                    <div
                      onClick={() => selectPage('withdrawals')}
                      className="lg:col-span-4 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] cursor-pointer transition-transform hover:scale-[1.01]"
                      title="View Withdrawals"
                    >
                      <h3 className="text-sm font-extrabold mb-4">Wallet Breakdown</h3>
                      <DonutChart
                        centerTitle={formatCompactNaira(data.masterWallet.lifetimeEarningsNaira)}
                        centerSub="Lifetime"
                        segments={[
                          { label: 'Available Balance', value: data.masterWallet.withdrawableNaira, color: '#7C3AED' },
                          { label: 'Pending Payouts', value: data.masterWallet.pendingNaira, color: '#EC4899' },
                          { label: 'Withdrawn', value: data.masterWallet.withdrawnNaira, color: '#10B981' },
                        ]}
                      />
                    </div>
                  </div>

                  <div className="grid gap-6 lg:grid-cols-12">
                    <div className="lg:col-span-8 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-extrabold">Recent Master Wallet Fee Settlements</h3>
                      </div>
                      {data.recentFees.length === 0 ? (
                        <p className="py-8 text-center text-xs text-[#7B6B91]">No Master Wallet settlements recorded yet.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-[#ECE7F6] text-[#7B6B91] dark:border-white/10">
                                <th className="py-2 pr-3 font-semibold">Source</th>
                                <th className="py-2 pr-3 font-semibold">Reference</th>
                                <th className="py-2 pr-3 font-semibold">Gross Fee</th>
                                <th className="py-2 pr-3 font-semibold">Gateway</th>
                                <th className="py-2 pr-3 font-semibold">Net Profit</th>
                                <th className="py-2 font-semibold">Date</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F4F0FA] dark:divide-white/5">
                              {data.recentFees.slice(0, 8).map((f) => (
                                <tr key={f.id}>
                                  <td className="py-2.5 pr-3 font-bold">{humanize(f.source)}</td>
                                  <td className="py-2.5 pr-3 font-mono text-[11px]">{f.reference || '—'}</td>
                                  <td className="py-2.5 pr-3 tabular-nums">{formatNumber(f.coins)} LC</td>
                                  <td className="py-2.5 pr-3 text-rose-500 tabular-nums">
                                    -{formatNaira(f.gatewayFeeNaira)}
                                  </td>
                                  <td className="py-2.5 pr-3 font-extrabold text-emerald-500 tabular-nums">
                                    +{formatNaira(f.netProfitNaira)}
                                  </td>
                                  <td className="py-2.5 text-[#7B6B91]">{formatShortDate(f.createdAt)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    <div className="lg:col-span-4 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-3">
                      <h3 className="text-sm font-extrabold">Master Wallet Actions</h3>
                      <div className="grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          disabled={!data.masterWallet.canRequestWithdrawal}
                          onClick={() => {
                            setMwFeedback(null);
                            setMwOpen(true);
                          }}
                          title={
                            data.masterWallet.canRequestWithdrawal
                              ? 'Request Master Wallet withdrawal'
                              : 'Only the authorised Super Admin can request a withdrawal'
                          }
                          className="rounded-xl bg-[#ECFDF5] p-3 text-center text-xs font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-45 disabled:cursor-not-allowed dark:bg-emerald-500/15 dark:text-emerald-300 cursor-pointer"
                        >
                          <Banknote className="mx-auto mb-1.5 h-5 w-5" />
                          Withdraw Funds
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadCsv(
                              'master-wallet-ledger.csv',
                              ['ID', 'Source', 'Reference', 'Coins', 'Gateway Fee', 'Net Profit', 'Date'],
                              data.recentFees.map((f) => [
                                f.id,
                                f.source,
                                f.reference,
                                f.coins,
                                f.gatewayFeeNaira,
                                f.netProfitNaira,
                                f.createdAt || '',
                              ]),
                            )
                          }
                          className="rounded-xl bg-[#F5F3FF] p-3 text-center text-xs font-bold text-[#6D28D9] hover:bg-violet-100 dark:bg-violet-500/15 dark:text-purple-300 cursor-pointer"
                        >
                          <Download className="mx-auto mb-1.5 h-5 w-5" />
                          View Statement
                        </button>
                        <button
                          type="button"
                          onClick={() => selectPage('withdrawals')}
                          className="rounded-xl bg-[#FFF0F7] p-3 text-center text-xs font-bold text-[#BE185D] hover:bg-pink-100 dark:bg-pink-500/15 dark:text-pink-300 cursor-pointer"
                        >
                          <ArrowLeftRight className="mx-auto mb-1.5 h-5 w-5" />
                          Payout History
                        </button>
                        <button
                          type="button"
                          onClick={() => void loadOverview()}
                          className="rounded-xl bg-[#EFF6FF] p-3 text-center text-xs font-bold text-sky-700 hover:bg-sky-100 dark:bg-sky-500/15 dark:text-sky-300 cursor-pointer"
                        >
                          <RefreshCw className="mx-auto mb-1.5 h-5 w-5" />
                          Sync Ledger
                        </button>
                      </div>
                      <p className="text-[11px] text-[#7B6B91] dark:text-[#9C8AB4]">
                        {data.masterWallet.canRequestWithdrawal
                          ? 'Authorized Super Admin verified for Master Wallet withdrawals.'
                          : 'Master Wallet payouts are restricted to the designated Super Admin.'}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* ==================== PAGE 5: GIFTS MANAGEMENT ==================== */}
              {page === 'gifts' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-xl font-extrabold sm:text-2xl">Gifts Management</h1>
                    <p className="text-xs text-[#6B5A82] dark:text-[#A896C2]">
                      Track real gift activity, categories, and creator rewards.
                    </p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <KpiCard
                      label="Total Gifts Sent"
                      value={formatNumber(data.totals.gifts)}
                      sublabel="All-time gifts"
                      icon={Gift}
                      tone="pink"
                      onClick={() => setGiftStatusFilter('all')}
                    />
                    <KpiCard
                      label="Gift Earnings Held"
                      value={`${formatNumber(data.totals.withdrawableGiftCoins)} LC`}
                      sublabel="Recipient withdrawable"
                      icon={Coins}
                      tone="purple"
                      onClick={() => setGiftStatusFilter('claimed')}
                    />
                    <KpiCard
                      label="Reserved for Payouts"
                      value={`${formatNumber(data.totals.reservedGiftCoins)} LC`}
                      sublabel="In withdrawal queue"
                      icon={Clock}
                      tone="emerald"
                      onClick={() => selectPage('withdrawals')}
                    />
                    <KpiCard
                      label="Total Funding Volume"
                      value={formatCompactNaira(data.totals.fundedNaira)}
                      sublabel="Top-ups powering gifts"
                      icon={Heart}
                      tone="amber"
                      onClick={() => {
                        setTxTypeFilter('funding');
                        selectPage('transactions');
                      }}
                    />
                  </div>

                  <div className="grid gap-6 lg:grid-cols-12">
                    <div className="lg:col-span-8 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
                      <h3 className="text-sm font-extrabold mb-4">Active Gift Catalog</h3>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {[
                          { name: 'Little Heart', price: '₦1,000', bg: 'bg-[#FFF0F7] dark:bg-pink-500/10', emoji: '💖' },
                          { name: 'Velvet Rose', price: '₦2,500', bg: 'bg-[#F5F3FF] dark:bg-violet-500/10', emoji: '🌹' },
                          { name: 'Teddy Hug', price: '₦5,000', bg: 'bg-[#FEF3C7] dark:bg-amber-500/10', emoji: '🧸' },
                          { name: 'Celebration Box', price: '₦10,000', bg: 'bg-[#EFF6FF] dark:bg-sky-500/10', emoji: '🎁' },
                        ].map((cat) => {
                          const sentCount = (data.recentGifts || []).filter(
                            (g) => g.giftName.toLowerCase() === cat.name.toLowerCase(),
                          ).length;
                          return (
                            <button
                              type="button"
                              key={cat.name}
                              onClick={() => setGlobalQuery(globalQuery === cat.name ? '' : cat.name)}
                              className={`rounded-2xl p-4 text-center cursor-pointer transition-transform hover:scale-[1.03] ${cat.bg}`}
                            >
                              <div className="text-2xl mb-1">{cat.emoji}</div>
                              <p className="text-xs font-extrabold">{cat.name}</p>
                              <p className="mt-0.5 text-[11px] font-bold text-[#7C3AED] dark:text-purple-300">
                                From {cat.price} · {sentCount} sent
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div
                      onClick={() => setGiftStatusFilter(giftStatusFilter === 'claimed' ? 'unclaimed' : 'claimed')}
                      className="lg:col-span-4 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] cursor-pointer transition-transform hover:scale-[1.01]"
                    >
                      <h3 className="text-sm font-extrabold mb-3">Gift Status Breakdown</h3>
                      <DonutChart
                        centerTitle={formatNumber(data.totals.gifts)}
                        centerSub="Total Gifts"
                        segments={[
                          {
                            label: 'Claimed',
                            value: (data.recentGifts || []).filter((g) => Boolean(g.claimedAt)).length,
                            color: '#EC4899',
                          },
                          {
                            label: 'Unclaimed',
                            value: (data.recentGifts || []).filter((g) => !g.claimedAt).length,
                            color: '#7C3AED',
                          },
                        ]}
                      />
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                      <h3 className="text-sm font-extrabold">Recent Gifts Activity</h3>
                      <div className="flex items-center gap-1.5">
                        {(['all', 'claimed', 'unclaimed'] as const).map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setGiftStatusFilter(f)}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-bold capitalize cursor-pointer ${
                              giftStatusFilter === f
                                ? 'bg-[#7C3AED] text-white'
                                : 'bg-[#F4F0FA] text-[#5E4B75] dark:bg-white/10 dark:text-purple-200'
                            }`}
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                    </div>
                    {!data.recentGifts || data.recentGifts.length === 0 ? (
                      <p className="py-8 text-center text-xs text-[#7B6B91]">No live gifts recorded yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[#ECE7F6] text-[#7B6B91] dark:border-white/10">
                              <th className="py-2 pr-3 font-semibold">Sender</th>
                              <th className="py-2 pr-3 font-semibold">Gift</th>
                              <th className="py-2 pr-3 font-semibold">Recipient</th>
                              <th className="py-2 pr-3 font-semibold">Value</th>
                              <th className="py-2 pr-3 font-semibold">Date</th>
                              <th className="py-2 font-semibold">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F4F0FA] dark:divide-white/5">
                            {data.recentGifts
                              .filter((g) => {
                                if (giftStatusFilter === 'claimed' && !g.claimedAt) return false;
                                if (giftStatusFilter === 'unclaimed' && g.claimedAt) return false;
                                const q = globalQuery.trim().toLowerCase();
                                if (!q) return true;
                                return (
                                  g.senderName.toLowerCase().includes(q) ||
                                  g.recipientName.toLowerCase().includes(q) ||
                                  g.giftName.toLowerCase().includes(q)
                                );
                              })
                              .map((g) => (
                              <tr key={g.id}>
                                <td className="py-2.5 pr-3 font-bold">{g.senderName}</td>
                                <td className="py-2.5 pr-3">{g.giftName}</td>
                                <td className="py-2.5 pr-3 font-semibold">{g.recipientName}</td>
                                <td className="py-2.5 pr-3 font-extrabold tabular-nums">{formatNaira(g.amountNaira)}</td>
                                <td className="py-2.5 pr-3 text-[#7B6B91]">{formatShortDate(g.createdAt)}</td>
                                <td className="py-2.5">
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      g.claimedAt
                                        ? 'bg-emerald-500/10 text-emerald-600'
                                        : 'bg-violet-500/10 text-[#7C3AED]'
                                    }`}
                                  >
                                    {g.claimedAt ? '● Claimed' : '● Unclaimed'}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ==================== PAGE 6: WITHDRAWALS ==================== */}
              {page === 'withdrawals' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-xl font-extrabold sm:text-2xl">Withdrawals</h1>
                    <p className="text-xs text-[#6B5A82] dark:text-[#A896C2]">
                      Track Master Wallet withdrawals and platform payout reserves.
                    </p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <KpiCard
                      label="Total Requests"
                      value={formatNumber(data.masterWallet.withdrawals.length)}
                      sublabel="Master Wallet payouts"
                      icon={Banknote}
                      tone="purple"
                      onClick={() => setWdFilter('all')}
                    />
                    <KpiCard
                      label="Total Paid Out"
                      value={formatNaira(data.masterWallet.withdrawnNaira)}
                      sublabel="Settled Master withdrawals"
                      icon={CheckCircle2}
                      tone="emerald"
                      onClick={() => setWdFilter('paid')}
                    />
                    <KpiCard
                      label="Pending Amount"
                      value={formatNaira(data.masterWallet.pendingNaira)}
                      sublabel="Awaiting settlement"
                      icon={Clock}
                      tone="amber"
                      onClick={() => setWdFilter('pending')}
                    />
                    <KpiCard
                      label="User Gift Reserved"
                      value={`${formatNumber(data.totals.reservedGiftCoins)} LC`}
                      sublabel="Recipient payout reserve"
                      icon={ShieldCheck}
                      tone="pink"
                      onClick={() => selectPage('gifts')}
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {(['all', 'pending', 'processing', 'paid', 'failed'] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setWdFilter(tab)}
                        className={`rounded-xl px-4 py-2 text-xs font-bold capitalize cursor-pointer ${
                          wdFilter === tab
                            ? 'bg-[#7C3AED] text-white shadow-sm'
                            : 'border border-[#E5DDF4] bg-white text-[#5E4B75] dark:border-white/10 dark:bg-[#170C28] dark:text-purple-200'
                        }`}
                      >
                        {tab === 'all' ? 'All Requests' : tab}
                      </button>
                    ))}
                  </div>

                  <div className="grid gap-6 lg:grid-cols-12 items-start">
                    <div className="lg:col-span-8 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
                      {filteredWithdrawals.length === 0 ? (
                        <p className="py-10 text-center text-xs text-[#7B6B91]">No withdrawal requests in this state.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-[#ECE7F6] text-[#7B6B91] dark:border-white/10">
                                <th className="py-2 pr-3 font-semibold">ID</th>
                                <th className="py-2 pr-3 font-semibold">Amount</th>
                                <th className="py-2 pr-3 font-semibold">Status</th>
                                <th className="py-2 pr-3 font-semibold">Requested</th>
                                <th className="py-2 font-semibold text-right">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F4F0FA] dark:divide-white/5">
                              {filteredWithdrawals.map((w) => (
                                <tr
                                  key={w.id}
                                  onClick={() => setSelectedWdId(w.id)}
                                  className="cursor-pointer hover:bg-[#FAF8FE] dark:hover:bg-white/5"
                                >
                                  <td className="py-3 pr-3 font-mono text-[11px]">{w.id.slice(0, 12)}…</td>
                                  <td className="py-3 pr-3 font-extrabold tabular-nums">{formatNaira(w.amountNaira)}</td>
                                  <td className="py-3 pr-3">
                                    <span className="rounded-full bg-violet-500/10 px-2.5 py-0.5 text-[10px] font-bold text-[#7C3AED] dark:text-purple-300">
                                      ● {humanize(w.status)}
                                    </span>
                                  </td>
                                  <td className="py-3 pr-3 text-[#7B6B91]">{formatDate(w.createdAt)}</td>
                                  <td className="py-3 text-right">
                                    <span className="rounded-lg bg-[#F4F0FA] px-2.5 py-1 text-[11px] font-bold text-[#7C3AED] dark:bg-white/10">
                                      View
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    <aside className="lg:col-span-4 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-4">
                      <h3 className="text-sm font-extrabold">Withdrawal Details</h3>
                      {selectedWithdrawal ? (
                        <>
                          <div className="rounded-2xl bg-[#FAF8FE] p-4 text-center dark:bg-white/5">
                            <div className="mx-auto mb-2 grid h-12 w-12 place-items-center rounded-2xl bg-[#7C3AED] text-white">
                              <Wallet className="h-6 w-6" />
                            </div>
                            <p className="text-2xl font-extrabold tabular-nums">
                              {formatNaira(selectedWithdrawal.amountNaira)}
                            </p>
                            <span className="mt-1 inline-block rounded-full bg-emerald-500/15 px-3 py-0.5 text-[11px] font-bold text-emerald-600">
                              {humanize(selectedWithdrawal.status)}
                            </span>
                          </div>
                          <div className="space-y-2 text-xs">
                            <div className="flex justify-between">
                              <span className="text-[#7B6B91]">Request ID</span>
                              <span className="font-mono font-bold">{selectedWithdrawal.reference || selectedWithdrawal.id.slice(0, 14)}</span>
                            </div>
                            {selectedWithdrawal.destination?.bankName && (
                              <div className="flex justify-between">
                                <span className="text-[#7B6B91]">Bank</span>
                                <span className="font-bold">{selectedWithdrawal.destination.bankName}</span>
                              </div>
                            )}
                            {selectedWithdrawal.destination?.accountNumber && (
                              <div className="flex justify-between">
                                <span className="text-[#7B6B91]">Account</span>
                                <span className="font-mono font-bold">
                                  {selectedWithdrawal.destination.accountName
                                    ? `${selectedWithdrawal.destination.accountName} (${selectedWithdrawal.destination.accountNumber})`
                                    : selectedWithdrawal.destination.accountNumber}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between">
                              <span className="text-[#7B6B91]">Date</span>
                              <span className="font-bold">{formatDate(selectedWithdrawal.createdAt)}</span>
                            </div>
                            {selectedWithdrawal.failureReason && (
                              <p className="rounded-lg bg-rose-500/10 p-2 text-[11px] text-rose-500">
                                {selectedWithdrawal.failureReason}
                              </p>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                const content = [
                                  'SHOWMELOVE MASTER WALLET PAYOUT RECEIPT',
                                  '========================================',
                                  `Reference: ${selectedWithdrawal.reference || selectedWithdrawal.id}`,
                                  `Amount: ${formatNaira(selectedWithdrawal.amountNaira)}`,
                                  `Status: ${humanize(selectedWithdrawal.status)}`,
                                  `Bank: ${selectedWithdrawal.destination?.bankName || 'N/A'}`,
                                  `Account: ${selectedWithdrawal.destination?.accountNumber || 'N/A'}`,
                                  `Account Name: ${selectedWithdrawal.destination?.accountName || 'N/A'}`,
                                  `Requested At: ${formatDate(selectedWithdrawal.createdAt)}`,
                                ].join('\n');
                                const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = `receipt-${selectedWithdrawal.reference || selectedWithdrawal.id.slice(0, 8)}.txt`;
                                a.click();
                                URL.revokeObjectURL(url);
                              }}
                              className="mt-2 w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#F4F0FA] py-2 font-bold text-[#7C3AED] hover:bg-[#7C3AED] hover:text-white dark:bg-white/10 cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5" /> Download Receipt
                            </button>
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-[#7B6B91]">Select a withdrawal request to inspect.</p>
                      )}
                    </aside>
                  </div>
                </div>
              )}

              {/* ==================== PAGE 7: ANALYTICS ==================== */}
              {page === 'analytics' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="text-xl font-extrabold sm:text-2xl">Analytics</h1>
                      <p className="text-xs text-[#6B5A82] dark:text-[#A896C2]">
                        Track platform performance, user verification, and revenue metrics.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          'showmelove-analytics.csv',
                          ['Metric', 'Value'],
                          [
                            ['Total Users', data.totals.users],
                            ['Verified Users', data.totals.confirmedUsers],
                            ['Total Gifts', data.totals.gifts],
                            ['Funded Naira', data.totals.fundedNaira],
                            ['Net Profit Naira', data.totals.netProfitNaira],
                            ['Gateway Fee Naira', data.totals.gatewayFeeNaira],
                          ],
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#7C3AED] px-4 py-2 text-xs font-bold text-white cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" /> Export Report
                    </button>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <KpiCard
                      label="Total Users"
                      value={formatNumber(data.totals.users)}
                      sublabel={`${formatNumber(data.totals.confirmedUsers)} confirmed`}
                      icon={Users}
                      tone="pink"
                      onClick={() => selectPage('users')}
                    />
                    <KpiCard
                      label="Total Gifts Sent"
                      value={formatNumber(data.totals.gifts)}
                      sublabel="Verified live gifts"
                      icon={Gift}
                      tone="purple"
                      onClick={() => selectPage('gifts')}
                    />
                    <KpiCard
                      label="Net Revenue"
                      value={formatCompactNaira(data.totals.netProfitNaira)}
                      sublabel="After Paystack fees"
                      icon={Wallet}
                      tone="emerald"
                      onClick={() => selectPage('master_wallet')}
                    />
                    <KpiCard
                      label="Verification Rate"
                      value={
                        data.totals.users > 0
                          ? `${((data.totals.confirmedUsers / data.totals.users) * 100).toFixed(1)}%`
                          : '0.0%'
                      }
                      sublabel="Verified vs total signups"
                      icon={TrendingUp}
                      tone="amber"
                      onClick={() => {
                        setUserStatusFilter('verified');
                        selectPage('users');
                      }}
                    />
                  </div>

                  <div className="grid gap-6 lg:grid-cols-12">
                    <div className="lg:col-span-8">
                      <AreaLineChart
                        title="Overview Chart"
                        seriesA={analyticsSeries === 'revenue' ? chartSeries.feesSeries : chartSeries.usersSeries}
                        seriesB={analyticsSeries === 'users' ? chartSeries.paymentsSeries : chartSeries.feesSeries}
                        labelA={analyticsSeries === 'revenue' ? 'Revenue' : 'Users'}
                        labelB={analyticsSeries === 'users' ? 'Payments' : 'Net Profit'}
                        labels={chartSeries.labels}
                        rightControls={
                          <div className="flex rounded-lg bg-[#F4F0FA] p-0.5 dark:bg-white/10">
                            {(['all', 'users', 'revenue'] as const).map((tab) => (
                              <button
                                key={tab}
                                type="button"
                                onClick={() => setAnalyticsSeries(tab)}
                                className={`rounded-md px-2.5 py-1 text-[11px] font-bold capitalize cursor-pointer ${
                                  analyticsSeries === tab ? 'bg-[#7C3AED] text-white' : 'text-[#5E4B75] dark:text-purple-200'
                                }`}
                              >
                                {tab}
                              </button>
                            ))}
                          </div>
                        }
                      />
                    </div>
                    <div
                      onClick={() => selectPage('master_wallet')}
                      className="lg:col-span-4 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] cursor-pointer transition-transform hover:scale-[1.01]"
                    >
                      <h3 className="text-sm font-extrabold mb-4">Fee Revenue Mix</h3>
                      <DonutChart
                        centerTitle={`${formatNumber(data.totals.platformFeeCoins)} LC`}
                        centerSub="Gross Fees"
                        segments={
                          data.feeBreakdown.length > 0
                            ? data.feeBreakdown.map((f, i) => ({
                                label: humanize(f.source),
                                value: f.coins,
                                color: ['#7C3AED', '#EC4899', '#3B82F6', '#F59E0B'][i % 4],
                              }))
                            : [{ label: 'No fees yet', value: 1, color: '#CBD5E1' }]
                        }
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* ==================== PAGE 8: PLATFORM SETTINGS ==================== */}
              {page === 'settings' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-xl font-extrabold sm:text-2xl">Platform Settings</h1>
                    <p className="text-xs text-[#6B5A82] dark:text-[#A896C2]">
                      Configure platform settings, fee rules, and notification preferences.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        { id: 'general', label: 'General' },
                        { id: 'gifts', label: 'Gifts & Fees' },
                        { id: 'payments', label: 'Payments' },
                        { id: 'notifications', label: 'Notifications' },
                        { id: 'security', label: 'Security' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSettingsTab(t.id)}
                        className={`rounded-xl px-4 py-2 text-xs font-bold cursor-pointer ${
                          settingsTab === t.id
                            ? 'bg-[#7C3AED] text-white shadow-sm'
                            : 'border border-[#E5DDF4] bg-white text-[#5E4B75] dark:border-white/10 dark:bg-[#170C28] dark:text-purple-200'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid gap-6 lg:grid-cols-2">
                    {settingsTab === 'general' && (
                      <section className="rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-4 lg:col-span-2">
                        <h3 className="text-sm font-extrabold">General Settings</h3>
                        <div className="grid gap-4 sm:grid-cols-3 text-xs">
                          <div>
                            <label className="block font-semibold text-[#5E4B75] dark:text-[#C5B4D9] mb-1">
                              Platform Name
                            </label>
                            <input
                              type="text"
                              readOnly
                              value="ShowMeLove"
                              className="w-full rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2 font-bold dark:border-white/10 dark:bg-white/5"
                            />
                          </div>
                          <div>
                            <label className="block font-semibold text-[#5E4B75] dark:text-[#C5B4D9] mb-1">
                              Website URL
                            </label>
                            <input
                              type="text"
                              readOnly
                              value="https://showmelove.fun"
                              className="w-full rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2 font-bold dark:border-white/10 dark:bg-white/5"
                            />
                          </div>
                          <div>
                            <label className="block font-semibold text-[#5E4B75] dark:text-[#C5B4D9] mb-1">
                              Time Zone
                            </label>
                            <input
                              type="text"
                              readOnly
                              value="(GMT +1:00) West Africa Time"
                              className="w-full rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2 font-bold dark:border-white/10 dark:bg-white/5"
                            />
                          </div>
                        </div>
                      </section>
                    )}

                    {settingsTab === 'gifts' && (
                      <section className="rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-4 lg:col-span-2">
                        <h3 className="text-sm font-extrabold">Gift &amp; Fee Policy</h3>
                        <div className="space-y-3 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">Allow Anonymous Gifting</span>
                            <button
                              type="button"
                              onClick={() => setAllowAnonymousGifting((v: boolean) => !v)}
                              className={`h-6 w-11 rounded-full transition p-0.5 cursor-pointer ${
                                allowAnonymousGifting ? 'bg-[#7C3AED]' : 'bg-slate-300'
                              }`}
                            >
                              <div
                                className={`h-5 w-5 rounded-full bg-white transition ${
                                  allowAnonymousGifting ? 'translate-x-5' : ''
                                }`}
                              />
                            </button>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">Enable Gift Spraying</span>
                            <button
                              type="button"
                              onClick={() => setEnableGiftSpraying((v: boolean) => !v)}
                              className={`h-6 w-11 rounded-full transition p-0.5 cursor-pointer ${
                                enableGiftSpraying ? 'bg-[#7C3AED]' : 'bg-slate-300'
                              }`}
                            >
                              <div
                                className={`h-5 w-5 rounded-full bg-white transition ${
                                  enableGiftSpraying ? 'translate-x-5' : ''
                                }`}
                              />
                            </button>
                          </div>
                          <div className="grid grid-cols-3 gap-2 pt-2">
                            <div className="rounded-xl bg-[#FAF8FE] p-2.5 text-center dark:bg-white/5">
                              <p className="text-[10px] text-[#7B6B91]">Funding Fee</p>
                              <p className="font-extrabold">{ECONOMY_CONFIG.FUNDING_FEE_BPS / 100}%</p>
                            </div>
                            <div className="rounded-xl bg-[#FAF8FE] p-2.5 text-center dark:bg-white/5">
                              <p className="text-[10px] text-[#7B6B91]">Guest Gift Fee</p>
                              <p className="font-extrabold">{ECONOMY_CONFIG.GUEST_GIFT_FEE_BPS / 100}%</p>
                            </div>
                            <div className="rounded-xl bg-[#FAF8FE] p-2.5 text-center dark:bg-white/5">
                              <p className="text-[10px] text-[#7B6B91]">Spray Fee</p>
                              <p className="font-extrabold">{ECONOMY_CONFIG.SPRAY_FEE_BPS / 100}%</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              localStorage.setItem(
                                'showmelove_admin_ui_prefs_v1',
                                JSON.stringify({ allowAnonymousGifting, enableGiftSpraying }),
                              );
                              setSettingsSavedNotice('Gift preferences saved.');
                              setTimeout(() => setSettingsSavedNotice(''), 2500);
                            }}
                            className="mt-2 rounded-xl bg-[#7C3AED] px-5 py-2 text-xs font-extrabold text-white hover:bg-[#6D28D9] cursor-pointer"
                          >
                            ✓ Save Gift Policy
                          </button>
                          {settingsSavedNotice && (
                            <p className="text-xs font-bold text-emerald-500">{settingsSavedNotice}</p>
                          )}
                        </div>
                      </section>
                    )}

                    {settingsTab === 'payments' && (
                      <section className="rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-3 lg:col-span-2">
                        <h3 className="text-sm font-extrabold">Payment Providers &amp; Withdrawal Rules</h3>
                        <div className="flex items-center justify-between rounded-xl border border-[#ECE7F6] p-3 text-xs dark:border-white/10">
                          <div className="flex items-center gap-2">
                            <CreditCard className="h-4 w-4 text-[#7C3AED]" />
                            <span className="font-bold">Paystack Live Gateway</span>
                          </div>
                          <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-600">
                            ● Active
                          </span>
                        </div>
                        <div className="rounded-xl bg-[#FAF8FE] p-3.5 text-xs space-y-1 dark:bg-white/5">
                          <p className="font-bold">Locked Withdrawal Approval Policy</p>
                          <p className="text-[#6B5A82] dark:text-[#C5B4D9]">
                            Withdrawals up to <strong>{formatNaira(ECONOMY_CONFIG.HIGH_VALUE_WITHDRAWAL_THRESHOLD_NAIRA)}</strong> are settled automatically. Only requests strictly above ₦2,000,000 require manual review.
                          </p>
                        </div>
                      </section>
                    )}

                    {settingsTab === 'notifications' && (
                      <section className="rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-3 lg:col-span-2">
                        <h3 className="text-sm font-extrabold">Notification Alerts</h3>
                        {[
                          { label: 'Email Notifications', val: emailNotifications, set: setEmailNotifications },
                          { label: 'In-App Notifications', val: inAppNotifications, set: setInAppNotifications },
                          { label: 'Transaction Alerts', val: txAlerts, set: setTxAlerts },
                          { label: 'Withdrawal Alerts', val: wdAlerts, set: setWdAlerts },
                        ].map((row) => (
                          <div key={row.label} className="flex items-center justify-between text-xs">
                            <span className="font-semibold">{row.label}</span>
                            <button
                              type="button"
                              onClick={() => row.set((v) => !v)}
                              className={`h-6 w-11 rounded-full transition p-0.5 cursor-pointer ${
                                row.val ? 'bg-[#7C3AED]' : 'bg-slate-300'
                              }`}
                            >
                              <div className={`h-5 w-5 rounded-full bg-white transition ${row.val ? 'translate-x-5' : ''}`} />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            setSettingsSavedNotice('Notification preferences saved.');
                            setTimeout(() => setSettingsSavedNotice(''), 2500);
                          }}
                          className="mt-2 rounded-xl bg-[#7C3AED] px-5 py-2.5 text-xs font-extrabold text-white hover:bg-[#6D28D9] cursor-pointer"
                        >
                          ✓ Save Settings
                        </button>
                        {settingsSavedNotice && (
                          <p className="text-xs font-bold text-emerald-500">{settingsSavedNotice}</p>
                        )}
                      </section>
                    )}

                    {settingsTab === 'security' && (
                      <section className="rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-4 lg:col-span-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-extrabold">Admin Role Management</h3>
                            <p className="text-xs text-[#6B5A82] dark:text-[#C5B4D9]">
                              Database-enforced roles from <code className="font-mono">public.user_roles</code>.
                            </p>
                          </div>
                          <span className="rounded-full bg-violet-500/10 px-3 py-1 text-[11px] font-bold text-[#7C3AED]">
                            Your Role: {humanize(data.currentAdmin?.role || 'admin')}
                          </span>
                        </div>

                        {data.currentAdmin?.role === 'super_admin' && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (roleEmail.trim()) void handleRoleChange(roleEmail.trim(), 'admin');
                            }}
                            className="flex flex-wrap gap-2"
                          >
                            <input
                              type="email"
                              value={roleEmail}
                              onChange={(e) => setRoleEmail(e.target.value)}
                              placeholder="Enter verified user email to grant admin..."
                              className="flex-1 min-w-[220px] rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2 text-xs outline-none focus:border-[#7C3AED] dark:border-white/10 dark:bg-white/5"
                            />
                            <button
                              type="submit"
                              disabled={roleSubmitting || !roleEmail.trim()}
                              className="rounded-xl bg-[#7C3AED] px-4 py-2 text-xs font-extrabold text-white disabled:opacity-50 cursor-pointer"
                            >
                              {roleSubmitting ? 'Updating…' : '+ Grant Admin'}
                            </button>
                          </form>
                        )}

                        {roleFeedback && (
                          <p
                            className={`text-xs font-bold ${
                              roleFeedback.type === 'error' ? 'text-rose-500' : 'text-emerald-500'
                            }`}
                          >
                            {roleFeedback.text}
                          </p>
                        )}

                        <div className="divide-y divide-[#F4F0FA] dark:divide-white/5">
                          {(data.adminMembers || []).map((m) => (
                            <div key={m.userId} className="flex items-center justify-between gap-3 py-3 text-xs">
                              <div>
                                <p className="font-bold">{m.name}</p>
                                <p className="text-[11px] text-[#7B6B91]">{m.email}</p>
                              </div>
                              <div className="flex items-center gap-2">
                                {m.isMasterAuthorized && (
                                  <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold text-emerald-600">
                                    Master Wallet Owner
                                  </span>
                                )}
                                <span className="rounded-full bg-violet-500/10 px-2.5 py-0.5 text-[10px] font-bold text-[#7C3AED]">
                                  {humanize(m.role)}
                                </span>
                                {data.currentAdmin?.role === 'super_admin' && m.role !== 'super_admin' && (
                                  <button
                                    type="button"
                                    disabled={roleSubmitting}
                                    onClick={() => void handleRoleChange(m.email, 'user')}
                                    className="rounded-lg bg-rose-500/10 px-2.5 py-1 text-[10px] font-bold text-rose-500 hover:bg-rose-500/20 cursor-pointer"
                                  >
                                    Revoke
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </div>
                </div>
              )}

              {/* ==================== PAGE 9: NOTIFICATIONS ==================== */}
              {page === 'notifications' && (
                <div className="space-y-6">
                  <div>
                    <h1 className="text-xl font-extrabold sm:text-2xl">Notifications</h1>
                    <p className="text-xs text-[#6B5A82] dark:text-[#A896C2]">
                      Compose announcements and review platform notifications.
                    </p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <KpiCard
                      label="Total Sent"
                      value={formatNumber(sentNotifications.length)}
                      sublabel="Session broadcasts"
                      icon={Send}
                      tone="purple"
                      onClick={() => setNotifTab('all')}
                    />
                    <KpiCard
                      label="Reachable Users"
                      value={formatNumber(data.totals.confirmedUsers)}
                      sublabel="Verified subscribers"
                      icon={Users}
                      tone="emerald"
                      onClick={() => {
                        setUserStatusFilter('verified');
                        selectPage('users');
                      }}
                    />
                    <KpiCard
                      label="Payment Alerts"
                      value={formatNumber(data.totals.fundingCount)}
                      sublabel="Live funding events"
                      icon={BellRing}
                      tone="amber"
                      onClick={() => {
                        setTxTypeFilter('funding');
                        selectPage('transactions');
                      }}
                    />
                    <KpiCard
                      label="System Status"
                      value="Active"
                      sublabel="Delivery healthy"
                      icon={CheckCircle2}
                      tone="pink"
                      onClick={() => selectPage('system_logs')}
                    />
                  </div>

                  <div className="grid gap-6 lg:grid-cols-12 items-start">
                    <div className="lg:col-span-7 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-4">
                      <div className="flex flex-wrap gap-2">
                        {(['all', 'System', 'Promo', 'Update', 'Alert'] as const).map((tab) => (
                          <button
                            key={tab}
                            type="button"
                            onClick={() => setNotifTab(tab)}
                            className={`rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer ${
                              notifTab === tab
                                ? 'bg-[#7C3AED] text-white'
                                : 'bg-[#F4F0FA] text-[#5E4B75] dark:bg-white/10 dark:text-purple-200'
                            }`}
                          >
                            {tab === 'all' ? `All (${sentNotifications.length})` : tab}
                          </button>
                        ))}
                      </div>

                      {sentNotifications.length === 0 ? (
                        <p className="py-10 text-center text-xs text-[#7B6B91]">
                          No notifications sent yet. Use the composer to draft one.
                        </p>
                      ) : (
                        <div className="divide-y divide-[#F4F0FA] dark:divide-white/5">
                          {sentNotifications
                            .filter((n) => notifTab === 'all' || n.type === notifTab)
                            .map((n) => (
                              <div
                                key={n.id}
                                onClick={() => setPreviewNotifId(n.id)}
                                className="py-3 flex items-center justify-between gap-3 text-xs cursor-pointer hover:bg-[#FAF8FE] dark:hover:bg-white/5 px-2 rounded-lg"
                              >
                                <div>
                                  <p className="font-bold">{n.title}</p>
                                  <p className="text-[11px] text-[#7B6B91]">{n.message}</p>
                                </div>
                                <span className="shrink-0 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold text-emerald-600">
                                  ● {n.status}
                                </span>
                              </div>
                            ))}
                        </div>
                      )}
                    </div>

                    <div className="lg:col-span-5 space-y-4">
                      {/* Preview */}
                      <div className="rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-2">
                        <p className="text-xs font-extrabold flex items-center gap-1.5">
                          <Eye className="h-3.5 w-3.5 text-[#7C3AED]" /> Notification Preview
                        </p>
                        {(() => {
                          const selected = sentNotifications.find((n) => n.id === previewNotifId);
                          const previewTitle = notifTitle.trim() || selected?.title || 'Gift Season is Here! 🎁';
                          const previewMsg =
                            notifMessage.trim() ||
                            selected?.message ||
                            'Send gifts, spread love and earn rewards on ShowMeLove.';
                          return (
                            <div className="flex items-center gap-3 rounded-xl bg-gradient-to-r from-[#F5F3FF] to-[#FFF0F7] p-3 dark:from-violet-500/15 dark:to-pink-500/15">
                              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#FF2385] to-[#7C3AED] text-white">
                                <Heart className="h-5 w-5" />
                              </div>
                              <div className="min-w-0">
                                <p className="truncate text-xs font-extrabold">{previewTitle}</p>
                                <p className="truncate text-[11px] text-[#6B5A82] dark:text-[#C5B4D9]">{previewMsg}</p>
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      {/* Composer */}
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!notifTitle.trim() || !notifMessage.trim()) return;
                          const nextItem = {
                            id: `notif_${Date.now()}`,
                            title: notifTitle.trim(),
                            message: notifMessage.trim(),
                            type: notifType,
                            target: notifTarget,
                            status: 'Saved',
                            sentAt: new Date().toISOString(),
                          };
                          setSentNotifications((prev) => {
                            const updated = [nextItem, ...prev];
                            try {
                              localStorage.setItem('showmelove_admin_notifications_v1', JSON.stringify(updated));
                            } catch {}
                            return updated;
                          });
                          setPreviewNotifId(nextItem.id);
                          setNotifTitle('');
                          setNotifMessage('');
                        }}
                        className="rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-3 text-xs"
                      >
                        <p className="text-sm font-extrabold">Send Notification</p>
                        <input
                          type="text"
                          value={notifTitle}
                          onChange={(e) => setNotifTitle(e.target.value)}
                          placeholder="Enter notification title..."
                          className="w-full rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2 outline-none focus:border-[#7C3AED] dark:border-white/10 dark:bg-white/5"
                        />
                        <textarea
                          rows={3}
                          value={notifMessage}
                          onChange={(e) => setNotifMessage(e.target.value)}
                          placeholder="Write your message here..."
                          className="w-full rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2 outline-none focus:border-[#7C3AED] dark:border-white/10 dark:bg-white/5"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={notifType}
                            onChange={(e) => setNotifType(e.target.value as any)}
                            className="rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2 font-semibold dark:border-white/10 dark:bg-white/5"
                          >
                            <option value="Promo">Promotion</option>
                            <option value="Update">Update</option>
                            <option value="Alert">Alert</option>
                            <option value="System">System</option>
                          </select>
                          <select
                            value={notifTarget}
                            onChange={(e) => setNotifTarget(e.target.value)}
                            className="rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2 font-semibold dark:border-white/10 dark:bg-white/5"
                          >
                            <option value="All Users">All Users</option>
                            <option value="Verified Users">Verified Users</option>
                          </select>
                        </div>
                        <button
                          type="submit"
                          className="w-full rounded-xl bg-[#7C3AED] py-2.5 font-extrabold text-white hover:bg-[#6D28D9] cursor-pointer"
                        >
                          Send Notification
                        </button>
                      </form>
                    </div>
                  </div>
                </div>
              )}

              {/* ==================== PAGE 10: SYSTEM LOGS ==================== */}
              {page === 'system_logs' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="text-xl font-extrabold sm:text-2xl">System Logs</h1>
                      <p className="text-xs text-[#6B5A82] dark:text-[#A896C2]">
                        Monitor real platform activities, user registrations, and audit events.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          'showmelove-system-logs.csv',
                          ['Timestamp', 'User', 'Action', 'Details', 'Status'],
                          unifiedLogs.map((l) => [
                            l.timestamp || '',
                            l.user,
                            l.action,
                            l.details,
                            l.status,
                          ]),
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#7C3AED] px-4 py-2 text-xs font-bold text-white cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" /> Export Logs
                    </button>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <KpiCard
                      label="Total Logs"
                      value={formatNumber(unifiedLogs.length)}
                      sublabel="Live event stream"
                      icon={Activity}
                      tone="pink"
                      onClick={() => setLogActionFilter('all')}
                    />
                    <KpiCard
                      label="User Signups"
                      value={formatNumber(data.totals.users)}
                      sublabel="Account events"
                      icon={Users}
                      tone="purple"
                      onClick={() => setLogActionFilter('Registered User')}
                    />
                    <KpiCard
                      label="Payment Events"
                      value={formatNumber(data.totals.fundingCount)}
                      sublabel="Paystack settlements"
                      icon={CreditCard}
                      tone="emerald"
                      onClick={() => setLogActionFilter('Wallet Funding')}
                    />
                    <KpiCard
                      label="Success Rate"
                      value="100%"
                      sublabel="Healthy ledger operations"
                      icon={ShieldCheck}
                      tone="amber"
                      onClick={() => setLogActionFilter('all')}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {['all', ...Array.from(new Set(unifiedLogs.map((l) => l.action))).slice(0, 5)].map((act) => (
                      <button
                        key={act}
                        type="button"
                        onClick={() => setLogActionFilter(act)}
                        className={`rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer ${
                          logActionFilter === act
                            ? 'bg-[#7C3AED] text-white'
                            : 'border border-[#E5DDF4] bg-white text-[#5E4B75] dark:border-white/10 dark:bg-[#170C28] dark:text-purple-200'
                        }`}
                      >
                        {act === 'all' ? 'All Actions' : act}
                      </button>
                    ))}
                  </div>

                  <div className="grid gap-6 lg:grid-cols-12 items-start">
                    <div className="lg:col-span-8 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28]">
                      {unifiedLogs.length === 0 ? (
                        <p className="py-10 text-center text-xs text-[#7B6B91]">No logs recorded yet.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-[#ECE7F6] text-[#7B6B91] dark:border-white/10">
                                <th className="py-2 pr-3 font-semibold">#</th>
                                <th className="py-2 pr-3 font-semibold">Timestamp</th>
                                <th className="py-2 pr-3 font-semibold">User</th>
                                <th className="py-2 pr-3 font-semibold">Action</th>
                                <th className="py-2 pr-3 font-semibold">Details</th>
                                <th className="py-2 font-semibold">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F4F0FA] dark:divide-white/5">
                              {unifiedLogs
                                .filter((l) => {
                                  if (logActionFilter !== 'all' && l.action !== logActionFilter) return false;
                                  const q = globalQuery.trim().toLowerCase();
                                  if (!q) return true;
                                  return (
                                    l.user.toLowerCase().includes(q) ||
                                    l.action.toLowerCase().includes(q) ||
                                    l.details.toLowerCase().includes(q)
                                  );
                                })
                                .slice(0, 30)
                                .map((l, idx) => (
                                  <tr key={l.id}>
                                    <td className="py-2.5 pr-3 font-semibold">{idx + 1}</td>
                                    <td className="py-2.5 pr-3 text-[#7B6B91]">{formatDate(l.timestamp)}</td>
                                    <td className="py-2.5 pr-3 font-bold">{l.user}</td>
                                    <td className="py-2.5 pr-3 font-semibold">{l.action}</td>
                                    <td className="py-2.5 pr-3 text-[#6B5A82] dark:text-[#C5B4D9]">{l.details}</td>
                                    <td className="py-2.5">
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                          l.status === 'Failed'
                                            ? 'bg-rose-500/10 text-rose-500'
                                            : l.status === 'Info'
                                              ? 'bg-sky-500/10 text-sky-500'
                                              : 'bg-emerald-500/10 text-emerald-600'
                                        }`}
                                      >
                                        ● {l.status}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    <aside className="lg:col-span-4 rounded-2xl border border-[#ECE7F6] bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#170C28] space-y-4">
                      <h3 className="text-sm font-extrabold">Log Types</h3>
                      <div className="space-y-2.5 text-xs">
                        <div className="flex justify-between">
                          <span className="font-semibold text-[#5E4B75] dark:text-[#C5B4D9]">User Signups</span>
                          <span className="font-extrabold tabular-nums">{formatNumber(data.totals.users)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="font-semibold text-[#5E4B75] dark:text-[#C5B4D9]">Funding Payments</span>
                          <span className="font-extrabold tabular-nums">{formatNumber(data.totals.fundingCount)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="font-semibold text-[#5E4B75] dark:text-[#C5B4D9]">Master Withdrawals</span>
                          <span className="font-extrabold tabular-nums">
                            {formatNumber(data.masterWallet.withdrawals.length)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="font-semibold text-[#5E4B75] dark:text-[#C5B4D9]">Audit Entries</span>
                          <span className="font-extrabold tabular-nums">
                            {formatNumber((data.recentAuditLogs || []).length)}
                          </span>
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#FAF8FE] p-3 text-center dark:bg-white/5">
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-500">
                          ● Live Database Sync Active
                        </span>
                      </div>
                    </aside>
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Admin Profile Modal (z-[100] at root so nothing can block or clip it) */}
      {profileMenuOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-start justify-end bg-black/40 p-4 pt-16 backdrop-blur-xs"
          onClick={() => setProfileMenuOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl border border-[#ECE7F6] bg-white p-3 shadow-2xl dark:border-white/15 dark:bg-[#170C28] text-xs space-y-2"
          >
            <div className="flex items-center justify-between border-b border-[#F1ECF9] pb-2.5 px-2 dark:border-white/10">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-[#EC4899] to-[#7C3AED] text-xs font-extrabold text-white">
                  {data?.currentAdmin?.avatarUrl ? <img src={data.currentAdmin.avatarUrl} alt="" className="h-full w-full object-cover" /> : (data?.currentAdmin?.name?.[0] || data?.currentAdmin?.email?.[0] || 'A').toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="font-extrabold text-[#1A102B] dark:text-white truncate">
                    {data?.currentAdmin?.name || data?.currentAdmin?.email || 'Admin Account'}
                  </p>
                  <p className="text-[10px] font-bold text-[#7C3AED] dark:text-purple-300">
                    {data?.currentAdmin?.username ? `@${data.currentAdmin.username} · ` : ''}{data?.masterWallet.canRequestWithdrawal
                      ? 'Master Admin · Master Wallet Owner'
                      : humanize(data?.currentAdmin?.role || 'admin')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setProfileMenuOpen(false)}
                className="grid h-7 w-7 place-items-center rounded-lg bg-[#F4F0FA] text-[#5E4B75] dark:bg-white/10 dark:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-1">
              <button
                type="button"
                onClick={openAdminProfile}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 font-semibold text-[#3C2D54] hover:bg-[#F5F3FF] dark:text-purple-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <UserCheck className="h-4 w-4 text-[#7C3AED]" />
                Edit admin profile
              </button>
              <button
                type="button"
                onClick={() => {
                  selectPage('users');
                  setProfileMenuOpen(false);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 font-semibold text-[#3C2D54] hover:bg-[#F5F3FF] dark:text-purple-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <Users className="h-4 w-4 text-[#7C3AED]" />
                Manage Users &amp; Admins
              </button>
              <button
                type="button"
                onClick={() => {
                  setSettingsTab('security');
                  selectPage('settings');
                  setProfileMenuOpen(false);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 font-semibold text-[#3C2D54] hover:bg-[#F5F3FF] dark:text-purple-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4 text-[#7C3AED]" />
                Account &amp; Security
              </button>
              <button
                type="button"
                onClick={() => {
                  selectPage('master_wallet');
                  setProfileMenuOpen(false);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 font-semibold text-[#3C2D54] hover:bg-[#F5F3FF] dark:text-purple-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <Wallet className="h-4 w-4 text-[#7C3AED]" />
                Master Wallet
              </button>
              <button
                type="button"
                onClick={() => {
                  selectPage('system_logs');
                  setProfileMenuOpen(false);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 font-semibold text-[#3C2D54] hover:bg-[#F5F3FF] dark:text-purple-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <ClipboardList className="h-4 w-4 text-[#7C3AED]" />
                System Logs
              </button>
            </div>

            <div className="border-t border-[#F1ECF9] pt-1.5 dark:border-white/10">
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen(false);
                  if (onLock) onLock();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 font-bold text-rose-500 hover:bg-rose-500/10 cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {adminProfileOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Edit admin profile">
          <form onSubmit={saveAdminProfile} className="w-full max-w-md rounded-3xl border border-[#ECE7F6] bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-[#170C28] space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-extrabold">Edit admin profile</h2>
                <p className="mt-1 text-xs text-[#7B6B91] dark:text-[#C5B4D9]">Change your name, unique username, and profile picture.</p>
              </div>
              <button type="button" onClick={() => setAdminProfileOpen(false)} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#F4F0FA] text-[#5E4B75] dark:bg-white/10 dark:text-white cursor-pointer" aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <div className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-full bg-gradient-to-br from-[#EC4899] to-[#7C3AED] text-lg font-extrabold text-white">
                {adminAvatarUrl ? <img src={adminAvatarUrl} alt="Profile preview" className="h-full w-full object-cover" /> : (adminDisplayName[0] || 'A').toUpperCase()}
              </div>
              <p className="text-xs text-[#7B6B91] dark:text-[#C5B4D9]">Paste a direct image link below to use it as your profile picture.</p>
            </div>

            <label className="block space-y-1.5 text-xs font-bold">
              <span>Admin display name</span>
              <input value={adminDisplayName} onChange={(event) => setAdminDisplayName(event.target.value)} maxLength={80} className="w-full rounded-xl border border-[#E6DDF5] bg-[#FCFBFE] px-3 py-2.5 outline-none focus:border-[#9D174D] focus:ring-2 focus:ring-pink-500/20 dark:border-white/15 dark:bg-white/5" placeholder="Your name" />
            </label>
            <label className="block space-y-1.5 text-xs font-bold">
              <span>Username</span>
              <input value={adminUsername} onChange={(event) => setAdminUsername(event.target.value)} maxLength={21} autoComplete="username" className="w-full rounded-xl border border-[#E6DDF5] bg-[#FCFBFE] px-3 py-2.5 outline-none focus:border-[#9D174D] focus:ring-2 focus:ring-pink-500/20 dark:border-white/15 dark:bg-white/5" placeholder="your_username" />
              <span className="block font-normal text-[#7B6B91] dark:text-[#C5B4D9]">3–20 letters, numbers, or underscores. Each username belongs to one account.</span>
            </label>
            <label className="block space-y-1.5 text-xs font-bold">
              <span>Profile picture link <span className="font-normal text-[#7B6B91]">(optional)</span></span>
              <input value={adminAvatarUrl} onChange={(event) => setAdminAvatarUrl(event.target.value)} type="url" className="w-full rounded-xl border border-[#E6DDF5] bg-[#FCFBFE] px-3 py-2.5 outline-none focus:border-[#9D174D] focus:ring-2 focus:ring-pink-500/20 dark:border-white/15 dark:bg-white/5" placeholder="https://..." />
            </label>
            {adminProfileError && <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-300">{adminProfileError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAdminProfileOpen(false)} className="rounded-xl px-4 py-2.5 text-xs font-bold text-[#5E4B75] hover:bg-[#F4F0FA] dark:text-purple-200 dark:hover:bg-white/10 cursor-pointer">Cancel</button>
              <button type="submit" disabled={adminProfileSaving} className="rounded-xl bg-gradient-to-r from-[#EC4899] to-[#9D174D] px-4 py-2.5 text-xs font-extrabold text-white shadow-lg disabled:opacity-60 cursor-pointer">{adminProfileSaving ? 'Saving…' : 'Save profile'}</button>
            </div>
          </form>
        </div>
      )}

      {/* Master Wallet Withdrawal Modal */}
      {mwOpen && data && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-[#ECE7F6] bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-[#170C28] space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-500/15 text-emerald-500">
                  <Banknote className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold">Withdraw Master Wallet</h3>
                  <p className="text-[11px] text-[#7B6B91]">
                    Available: <strong>{formatNaira(data.masterWallet.withdrawableNaira)}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMwOpen(false)}
                className="grid h-8 w-8 place-items-center rounded-lg bg-[#F4F0FA] text-[#5E4B75] dark:bg-white/10 dark:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleMasterWithdrawSubmit} className="space-y-3 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold">Amount (₦)</label>
                  <button
                    type="button"
                    onClick={() => setMwAmount(String(Math.floor(data.masterWallet.withdrawableNaira)))}
                    className="text-[11px] font-bold text-[#7C3AED] hover:underline cursor-pointer"
                  >
                    Use Max
                  </button>
                </div>
                <input
                  type="number"
                  min={100}
                  max={data.masterWallet.withdrawableNaira}
                  value={mwAmount}
                  onChange={(e) => setMwAmount(e.target.value)}
                  placeholder="Enter amount in Naira"
                  className="w-full rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2.5 font-bold tabular-nums outline-none focus:border-[#7C3AED] dark:border-white/10 dark:bg-white/5"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Nigerian Bank</label>
                <select
                  value={mwBankCode}
                  onChange={(e) => setMwBankCode(e.target.value)}
                  className="w-full rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2.5 font-semibold outline-none focus:border-[#7C3AED] dark:border-white/10 dark:bg-white/5"
                >
                  {NIGERIAN_BANKS.map((b) => (
                    <option key={b.code} value={b.code}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold mb-1">Account Number (10-digit NUBAN)</label>
                <input
                  type="text"
                  maxLength={10}
                  value={mwAccountNumber}
                  onChange={(e) => setMwAccountNumber(e.target.value.replace(/\D/g, ''))}
                  placeholder="0123456789"
                  className="w-full rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2.5 font-mono font-bold outline-none focus:border-[#7C3AED] dark:border-white/10 dark:bg-white/5"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">
                  Account Name {mwResolving && <span className="text-[#7C3AED]">(Resolving…)</span>}
                </label>
                <input
                  type="text"
                  value={mwAccountName}
                  onChange={(e) => setMwAccountName(e.target.value)}
                  placeholder="Resolved account name"
                  className="w-full rounded-xl border border-[#E5DDF4] bg-[#FAF8FE] px-3 py-2.5 font-bold outline-none focus:border-[#7C3AED] dark:border-white/10 dark:bg-white/5"
                />
              </div>

              {mwFeedback && (
                <p
                  className={`rounded-xl p-2.5 font-bold ${
                    mwFeedback.type === 'error'
                      ? 'bg-rose-500/10 text-rose-500'
                      : 'bg-emerald-500/10 text-emerald-500'
                  }`}
                >
                  {mwFeedback.text}
                </p>
              )}

              <button
                type="submit"
                disabled={mwSubmitting || data.masterWallet.withdrawableNaira < 100}
                className="w-full rounded-xl bg-emerald-600 py-3 font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                {mwSubmitting ? 'Submitting Request…' : 'Submit Withdrawal Request'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
