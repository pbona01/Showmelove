import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  CollectionId,
  DemoBankAccount,
  GiftCatalogItem,
  PayoutRequest,
  SentGift,
  SprayLayoutId,
  ShowmeloveStoreState,
  UserRole,
  WalletState,
} from '../types/showmelove';
import {
  buyLoveCoins,
  claimGiftIdempotent,
  createGiftSnapshot,
  ensureWallet,
  markGiftRevealed as applyMarkGiftRevealed,
  normalizeEmail,
  resolveWithdrawal,
  settleDuePendingEarnings,
  settleLoveCoinSpray,
  type ClaimResult,
  type ComposeGiftDraft,
  type CheckoutResult,
} from '../services/giftRules';
import { showmeloveStorage } from '../services/storage';
import { audioStorage } from '../services/audioStorage';
import { cacheUsername, cachedUsername } from '../services/usernameCache';
import { supabase } from '../lib/supabase';
import {
  fetchIncomingGiftsForUser,
  fetchSharedGiftFromSupabase,
} from '../services/supabaseBridge';

interface ShowmeloveContextValue {
  state: ShowmeloveStoreState;
  currentWallet: WalletState;
  sprayEarnings: SprayEarning[];
  switchRole: (role: UserRole) => void;
  signInDemoEmail: (email: string, displayName?: string) => void;
  resetDemo: () => Promise<void>;
  submitCheckout: (draft: ComposeGiftDraft) => Promise<CheckoutResult>;
  purchaseLoveCoins: (coins: number) => { ok: boolean; error?: string };
  sprayLoveCoins: (input: { coins: number; recipientEmail?: string; layoutId: SprayLayoutId }) => Promise<{ ok: boolean; error?: string }>;
  markGiftRevealed: (giftId: string) => void;
  claimGift: (giftId: string, overrideEmail?: string, overrideUsername?: string) => ClaimResult;
  getGiftById: (giftId: string) => SentGift | undefined;
  resolveGiftAsync: (giftId: string) => Promise<SentGift | undefined>;
  submitWithdrawal: (
    amountNaira: number,
    bankAccount: DemoBankAccount,
    reference: string,
  ) => Promise<{ ok: boolean; error?: string; payoutId?: string; status?: string }>;
  resolvePayout: (
    payoutId: string,
    outcome: 'completed' | 'failed',
    reason?: string,
  ) => { ok: boolean; error?: string };
  updateDefaultBankAccount: (bankAccount: DemoBankAccount) => void;
  updateCatalogItem: (id: string, patch: Partial<GiftCatalogItem>) => void;
  setSeasonalConfig: (collection: CollectionId, enabled: boolean) => void;
  updateUserProfile: (profile: { displayName?: string; username?: string }) => Promise<void>;
  refreshLiveWallet: (userId?: string, email?: string) => Promise<void>;
}

export interface SprayEarning {
  reference: string;
  layoutId: string;
  direction: 'sent' | 'received';
  grossCoins: number;
  feeCoins: number;
  netCoins: number;
  createdAt: string;
  availableAt: string;
  releasedAt: string | null;
}

const ShowmeloveContext = createContext<ShowmeloveContextValue | null>(null);

export function ShowmeloveProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ShowmeloveStoreState>(() => showmeloveStorage.load());
  const [sprayEarnings, setSprayEarnings] = useState<SprayEarning[]>([]);
  const stateRef = useRef<ShowmeloveStoreState>(state);
  stateRef.current = state;

  const commitNext = useCallback((next: ShowmeloveStoreState) => {
    stateRef.current = next;
    showmeloveStorage.save(next);
    setState(next);
  }, []);

  useEffect(() => {
    const unsubscribe = showmeloveStorage.subscribeCrossTab((externalState) => {
      stateRef.current = externalState;
      setState(externalState);
    });
    return unsubscribe;
  }, []);

  const switchRole = useCallback(
    (role: UserRole) => {
      // Role switching is not a production feature. Supabase sessions provide
      // the real identity, and server-backed roles control admin access.
      if (role !== 'guest') return;
      const prev = stateRef.current;
      setSprayEarnings([]);
      commitNext({
        ...prev,
        activeRole: 'guest',
        signedInEmail: '',
        signedInName: 'Guest',
      });
    },
    [commitNext],
  );

  const signInDemoEmail = useCallback(
    (email: string, displayName?: string) => {
      const normalized = normalizeEmail(email);
      const prev = stateRef.current;
      if (normalized !== prev.signedInEmail) setSprayEarnings([]);
      commitNext({
        ...prev,
        activeRole: normalized ? 'recipient' : 'guest',
        signedInEmail: normalized,
        signedInName: displayName?.trim() || normalized.split('@')[0] || 'Member',
      });
    },
    [commitNext],
  );

  // Supabase sessions are the source of identity in production.
  const refreshLiveWallet = useCallback(
    async (userId?: string, email?: string) => {
      try {
        let targetUserId = userId;
        let targetEmail = email;
        if (supabase && (!targetUserId || !targetEmail)) {
          const { data: sessionData } = await supabase.auth.getSession();
          targetUserId = sessionData?.session?.user?.id;
          targetEmail = sessionData?.session?.user?.email;
        }
        if (!targetEmail) {
          targetEmail = stateRef.current.signedInEmail;
        }
        if (!targetEmail) return;

        const normEmail = normalizeEmail(targetEmail);
        const prev = stateRef.current;
        const current = ensureWallet(prev.walletsByEmail, normEmail);

        let nextGifts = [...prev.gifts];
        let balanceChanged = false;
        let nextLoveCoins = current.loveCoinsBalance;
        let nextEarnings = current.availableEarningsNaira;
        let nextReserved = current.reservedEarningsNaira;
        let nextPending = current.pendingEarningsNaira ?? 0;
        let nextPayoutRequests = prev.payoutRequests;
        const nextCoinTx = [...current.coinTransactions];
        const nextEarnTx = [...current.earningsTransactions];

        // 1. Sync live wallet balance from Supabase wallets table
        if (supabase && targetUserId) {
          // These idempotent database operations make earnings available only
          // after the next working-day release time (11:00 AM WAT).
          await supabase.rpc('release_matured_spray_earnings');
          await supabase.rpc('release_matured_gift_earnings');
          await supabase.rpc('settle_my_due_pending_earnings');
          const { data: sessionData } = await supabase.auth.getSession();
          if (sessionData.session?.user.id === targetUserId) {
            const payoutResponse = await fetch('/api/paystack/transfer', {
              headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
            }).catch(() => null);
            if (payoutResponse?.ok) {
              const result = await payoutResponse.json() as { withdrawals?: Array<{
                reference: string; amount_coins: number; bank_name: string; bank_code: string;
                account_number: string; account_name: string; status: string;
                failure_reason: string | null; created_at: string; settled_at: string | null;
              }> };
              if (Array.isArray(result.withdrawals)) {
                nextPayoutRequests = result.withdrawals.map((row): PayoutRequest => ({
                  id: row.reference, createdAt: row.created_at,
                  resolvedAt: row.settled_at || undefined, recipientEmail: normEmail,
                  amountNaira: Number(row.amount_coins), feeNaira: 0,
                  netAmountNaira: Number(row.amount_coins),
                  bankAccount: { bankName: row.bank_name, bankCode: row.bank_code,
                    accountNumber: row.account_number, accountName: row.account_name },
                  status: row.status === 'paid' ? 'completed'
                    : row.status === 'failed' || row.status === 'reversed' ? 'failed' : 'pending',
                  failureReason: row.failure_reason || undefined,
                  paystackReference: row.reference,
                }));
              }
            }
          }
          const { data: walletData, error } = await supabase
            .from('wallets')
            .select('love_coins_balance,withdrawable_gift_coins_balance,pending_withdrawable_coins_balance,reserved_withdrawable_gift_coins_balance')
            .eq('user_id', targetUserId)
            .maybeSingle();

          if (!error && walletData && typeof walletData.love_coins_balance === 'number') {
            if (current.loveCoinsBalance !== walletData.love_coins_balance) {
              nextLoveCoins = walletData.love_coins_balance;
              balanceChanged = true;
            }
            if (typeof walletData.withdrawable_gift_coins_balance === 'number' &&
                current.availableEarningsNaira !== walletData.withdrawable_gift_coins_balance) {
              nextEarnings = walletData.withdrawable_gift_coins_balance;
              balanceChanged = true;
            }
            if (typeof walletData.reserved_withdrawable_gift_coins_balance === 'number' &&
                current.reservedEarningsNaira !== walletData.reserved_withdrawable_gift_coins_balance) {
              nextReserved = walletData.reserved_withdrawable_gift_coins_balance;
              balanceChanged = true;
            }
            if (typeof walletData.pending_withdrawable_coins_balance === 'number') {
              nextPending = walletData.pending_withdrawable_coins_balance;
              if (nextPending !== (current.pendingEarningsNaira ?? 0)) balanceChanged = true;
            }
          }
          const { data: sprayRows } = await supabase
            .from('spray_earnings')
            .select('reference,sender_id,recipient_id,layout_id,gross_coins,fee_coins,net_coins,created_at,available_at,released_at')
            .or(`sender_id.eq.${targetUserId},recipient_id.eq.${targetUserId}`)
            .order('created_at', { ascending: false })
            .limit(500);
          if (sprayRows) {
            const mapped = sprayRows.map((row) => ({
              reference: String(row.reference),
              layoutId: String(row.layout_id),
              direction: row.sender_id === targetUserId ? 'sent' as const : 'received' as const,
              grossCoins: Number(row.gross_coins),
              feeCoins: Number(row.fee_coins),
              netCoins: Number(row.net_coins),
              createdAt: String(row.created_at),
              availableAt: String(row.available_at),
              releasedAt: row.released_at ? String(row.released_at) : null,
            }));
            setSprayEarnings((previous) =>
              JSON.stringify(previous) === JSON.stringify(mapped) ? previous : mapped);
            const serverPendingSprays = mapped
              .filter((row) => row.direction === 'received' && !row.releasedAt)
              .reduce((sum, row) => sum + row.netCoins, 0);
            const effectivePending = (Number(walletData?.pending_withdrawable_coins_balance) || 0) + serverPendingSprays;
            if (effectivePending !== nextPending) {
              nextPending = effectivePending;
              balanceChanged = true;
            }
          }

          // Sync live wallet_transactions (sprays sent/received, coin funding, gift spends)
          const { data: txRows } = await supabase
            .from('wallet_transactions')
            .select('id,kind,coins_delta,reference,created_at')
            .eq('user_id', targetUserId)
            .order('created_at', { ascending: false })
            .limit(100);

          if (txRows && txRows.length > 0) {
            for (const row of txRows) {
              const txId = String(row.reference || row.id);
              const kind = String(row.kind || '');
              const delta = Number(row.coins_delta || 0);
              const createdAt = String(row.created_at || new Date().toISOString());

              if (kind.startsWith('spray_received_') || kind === 'gift_pending' || kind.startsWith('spray_available_')) {
                if (!nextEarnTx.some((t) => t.id === txId || t.relatedId === txId)) {
                  const layoutLabel = kind.replace(/^spray_(received|available)_/, '').toUpperCase();
                  nextEarnTx.push({
                    id: txId,
                    createdAt,
                    type: kind === 'gift_pending' ? 'pending_gift' : kind.startsWith('spray_available_') ? 'settlement' : 'pending_spray',
                    amountNaira: delta,
                    description: kind === 'gift_pending'
                      ? 'Gift received · settles next working day'
                      : kind.startsWith('spray_available_')
                        ? `${layoutLabel} spray settled to withdrawable`
                        : `Received ${layoutLabel} spray · settles next working day`,
                    relatedId: txId,
                  });
                  balanceChanged = true;
                }
              } else if (!nextCoinTx.some((t) => t.id === txId || t.relatedGiftId === txId)) {
                const isSpraySent = kind.startsWith('spray_sent_');
                const layoutLabel = kind.replace('spray_sent_', '').toUpperCase();
                nextCoinTx.push({
                  id: txId,
                  createdAt,
                  type: kind === 'paystack_funding' ? 'purchase' : 'spend',
                  coinsDelta: delta,
                  amountNaira: Math.abs(delta),
                  description: isSpraySent
                    ? `Sprayed ${Math.abs(delta).toLocaleString('en-NG')} LC (${layoutLabel})`
                    : kind === 'paystack_funding'
                      ? `Purchased ${delta.toLocaleString('en-NG')} Love Coins`
                      : kind === 'gift_sent'
                        ? `Sent Love Coin gift (${Math.abs(delta).toLocaleString('en-NG')} LC)`
                        : kind.replace(/_/g, ' '),
                });
                balanceChanged = true;
              }
            }
          }
        }

        // 2. Cross-device gift sync: fetch all incoming gifts addressed to this user from Supabase
        let targetUsername = cachedUsername(normEmail);
        if (!targetUsername && supabase && targetUserId) {
          const { data: profileRow } = await supabase
            .from('profiles')
            .select('username')
            .eq('id', targetUserId)
            .maybeSingle();
          if (profileRow && typeof profileRow.username === 'string' && profileRow.username.trim()) {
            targetUsername = profileRow.username.trim().toLowerCase();
          }
        }
        if (!targetUsername) {
          targetUsername = normEmail.split('@')[0];
        }
        const incomingGifts = await fetchIncomingGiftsForUser(normEmail, targetUsername);
        if (incomingGifts.length > 0) {
          for (const gift of incomingGifts) {
            if (!nextGifts.some((g) => g.id === gift.id)) {
              nextGifts = [gift, ...nextGifts];
              balanceChanged = true;

              // The signed database ledger supplies pending and available credits.
            }
          }
        }

        const nextState = {
          ...prev,
          gifts: nextGifts,
          walletsByEmail: {
            ...prev.walletsByEmail,
            [normEmail]: {
              ...current,
              loveCoinsBalance: nextLoveCoins,
              availableEarningsNaira: nextEarnings,
              reservedEarningsNaira: nextReserved,
              pendingEarningsNaira: nextPending,
              coinTransactions: nextCoinTx,
              earningsTransactions: nextEarnTx,
            },
          },
        };
        const updatedState = supabase && targetUserId ? nextState : settleDuePendingEarnings(nextState);

        if (balanceChanged || nextGifts.length !== prev.gifts.length ||
            JSON.stringify(nextPayoutRequests) !== JSON.stringify(prev.payoutRequests)) {
          commitNext({ ...updatedState, payoutRequests: nextPayoutRequests });
        }
      } catch {
        // Fallback gracefully
      }
    },
    [commitNext],
  );

  useEffect(() => {
    let activeUserId = '';
    let activeUserEmail = '';

    const applySession = (session: any) => {
      const email = session?.user?.email;
      const metadata = session?.user?.user_metadata || {};
      const displayName = String(
        metadata.display_name ||
        metadata.full_name ||
        metadata.username ||
        (email ? email.split('@')[0] : '')
      );
      if (email) {
        activeUserId = session?.user?.id || '';
        activeUserEmail = email;
        if (typeof metadata.username === 'string') cacheUsername(email, metadata.username);
        const savedBank = metadata.default_bank_account;
        if (savedBank && typeof savedBank === 'object' && savedBank.accountNumber && savedBank.accountName) {
          const prev = stateRef.current;
          if (!prev.defaultBankAccount.accountNumber) {
            commitNext({
              ...prev,
              defaultBankAccount: {
                bankName: String(savedBank.bankName || prev.defaultBankAccount.bankName || ''),
                bankCode: String(savedBank.bankCode || prev.defaultBankAccount.bankCode || ''),
                accountNumber: String(savedBank.accountNumber || ''),
                accountName: String(savedBank.accountName || ''),
              },
            });
          }
        }
        signInDemoEmail(email, displayName);
        void refreshLiveWallet(activeUserId, email);
      }
    };

    if (supabase) {
      void supabase.auth.getSession().then(({ data }: { data: any }) => {
        applySession(data.session);
      });

      const { data } = supabase.auth.onAuthStateChange((_event: any, session: any) => {
        applySession(session);
      });

      const handleFocus = () => {
        if (activeUserId && activeUserEmail) {
          void refreshLiveWallet(activeUserId, activeUserEmail);
        }
      };
      window.addEventListener('focus', handleFocus);

      // Periodic live background sync every 8 seconds (paused while tab is hidden)
      const syncInterval = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        if (activeUserEmail) {
          void refreshLiveWallet(activeUserId, activeUserEmail);
        }
      }, 8000);

      return () => {
        data.subscription.unsubscribe();
        window.removeEventListener('focus', handleFocus);
        window.clearInterval(syncInterval);
      };
    } else {
      // Fallback polling for offline/preview environments
      const syncInterval = window.setInterval(() => {
        void refreshLiveWallet();
      }, 8000);
      return () => {
        window.clearInterval(syncInterval);
      };
    }
  }, [refreshLiveWallet, signInDemoEmail]);

  const resetDemo = useCallback(async () => {
    await audioStorage.clearAll().catch(() => undefined);
    const fresh = showmeloveStorage.reset();
    stateRef.current = fresh;
    setState(fresh);
  }, []);

  const submitCheckout = useCallback(
    async (draft: ComposeGiftDraft): Promise<CheckoutResult> => {
      const current = stateRef.current;
      if (draft.paymentMode !== 'coin_balance' || !supabase) {
        return { ok: false, error: 'Complete card or bank payments through Paystack checkout.', nextState: current };
      }
      const existing = current.gifts.find((gift) => gift.checkoutAttemptId === draft.checkoutAttemptId);
      if (existing) return { ok: true, alreadyProcessed: true, gift: existing, nextState: current };
      const { data } = await supabase.auth.getSession();
      if (!data.session?.user?.email) {
        return { ok: false, error: 'Sign in again before sending this gift.', nextState: current };
      }
      const snapshot = createGiftSnapshot(draft.catalogItem, draft.amountNaira);
      const { error: rpcError } = await supabase.rpc('send_love_coin_gift', {
        p_gift_id: draft.giftId, p_checkout_attempt_id: draft.checkoutAttemptId,
        p_recipient_email: draft.recipientEmail.trim().toLowerCase(),
        p_recipient_name: draft.recipientName.trim(), p_sender_name: draft.senderName.trim(),
        p_amount_naira: draft.amountNaira, p_promise_text: draft.promiseText.trim(),
        p_promise_card_style: draft.promiseCardStyle ?? 'silk-crimson',
        p_message_text: draft.messageText?.trim() || null, p_emote: draft.emote,
        p_has_voice_note: draft.hasVoiceNote, p_voice_note_source: draft.voiceNoteSource,
        p_voice_note_duration_sec: draft.voiceNoteDurationSec ?? null,
        p_snapshot: snapshot, p_voice_note_url: draft.voiceNoteUrl ?? null,
      });
      if (rpcError) return { ok: false, error: rpcError.message, nextState: current };
      const gift: SentGift = {
        id: draft.giftId, checkoutAttemptId: draft.checkoutAttemptId, createdAt: draft.createdAt,
        senderName: draft.senderName.trim(), senderEmail: data.session.user.email,
        recipientName: draft.recipientName.trim(), recipientEmail: draft.recipientEmail.trim().toLowerCase(),
        promiseText: draft.promiseText.trim(), promiseCardStyle: draft.promiseCardStyle ?? 'silk-crimson',
        messageText: draft.messageText?.trim() || undefined, emote: draft.emote,
        amountNaira: draft.amountNaira, coinsSpent: draft.amountNaira, platformFeeNaira: 0,
        recipientEarningsNaira: draft.amountNaira, hasVoiceNote: draft.hasVoiceNote,
        voiceNoteSource: draft.voiceNoteSource, voiceNoteBlobKey: draft.voiceNoteBlobKey,
        voiceNoteUrl: draft.voiceNoteUrl, voiceNoteDurationSec: draft.voiceNoteDurationSec, snapshot,
      };
      const latest = stateRef.current;
      const nextState = { ...latest,
        gifts: latest.gifts.some((item) => item.id === gift.id) ? latest.gifts : [gift, ...latest.gifts],
        processedCheckoutIds: [...latest.processedCheckoutIds, draft.checkoutAttemptId],
      };
      commitNext(nextState);
      await refreshLiveWallet(data.session.user.id, data.session.user.email);
      return { ok: true, gift, nextState };
    },
    [commitNext, refreshLiveWallet],
  );

  const purchaseLoveCoins = useCallback(
    (coins: number): { ok: boolean; error?: string } => {
      const txId = `ctx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const now = new Date().toISOString();
      const prev = stateRef.current;
      const res = buyLoveCoins(prev, prev.signedInEmail, coins, txId, now);
      commitNext(res.nextState);
      return { ok: res.ok, error: res.error };
    },
    [commitNext],
  );

  const sprayLoveCoins = useCallback(
    async (input: { coins: number; recipientEmail?: string; layoutId: SprayLayoutId }): Promise<{ ok: boolean; error?: string }> => {
      if (!supabase || !stateRef.current.signedInEmail) {
        return { ok: false, error: 'Sign in to spray Love Coins.' };
      }
      if (!input.recipientEmail) {
        return { ok: false, error: 'Choose a registered recipient before spraying.' };
      }
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token;
      if (!accessToken) return { ok: false, error: 'Your session expired. Sign in again.' };
      try {
        const response = await fetch('/api/wallet/spray', {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reference: `spray_${crypto.randomUUID().replace(/-/g, '')}`,
            recipient: input.recipientEmail,
            coins: input.coins,
            layoutId: input.layoutId,
          }),
        });
        const body = await response.json().catch(() => ({})) as { error?: string };
        if (!response.ok) return { ok: false, error: body.error || 'Spray could not be completed.' };
        await refreshLiveWallet(data.session?.user?.id, data.session?.user?.email);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Spray service is unavailable. Try again.' };
      }
    },
    [refreshLiveWallet],
  );

  const markGiftRevealed = useCallback(
    (giftId: string) => {
      const now = new Date().toISOString();
      const prev = stateRef.current;
      const next = applyMarkGiftRevealed(prev, giftId, now);
      if (next !== prev) {
        commitNext(next);
      }
    },
    [commitNext],
  );

  const claimGift = useCallback(
    (giftId: string, overrideEmail?: string, overrideUsername?: string): ClaimResult => {
      const now = new Date().toISOString();
      const prev = stateRef.current;
      const emailToUse = overrideEmail ?? prev.signedInEmail;
      const usernameToUse = overrideUsername ?? (cachedUsername(emailToUse) || emailToUse.split('@')[0]);
      const result = claimGiftIdempotent(prev, giftId, emailToUse, now, usernameToUse);
      // Opening a gift is independent of server-side earnings settlement.
      commitNext(supabase ? { ...result.nextState, walletsByEmail: prev.walletsByEmail } : result.nextState);
      if (result.status === 'claimed_now' && supabase && emailToUse) {
        void supabase
          .from('gifts')
          .update({
            claimed_at: now,
            claimed_by_email: emailToUse.trim().toLowerCase(),
          })
          .eq('id', giftId);
      }
      return result;
    },
    [commitNext],
  );

  const getGiftById = useCallback(
    (giftId: string): SentGift | undefined => {
      const found = state.gifts.find((g) => g.id === giftId);
      if (found) return found;
      return undefined;
    },
    [state.gifts],
  );

  const resolveGiftAsync = useCallback(
    async (giftId: string): Promise<SentGift | undefined> => {
      const local = getGiftById(giftId);
      if (local) return local;
      const remote = await fetchSharedGiftFromSupabase(giftId);
      if (remote) {
        const prev = stateRef.current;
        if (!prev.gifts.some((g) => g.id === remote.id)) {
          commitNext({
            ...prev,
            gifts: [remote, ...prev.gifts],
          });
        }
        return remote;
      }
      return undefined;
    },
    [commitNext, getGiftById],
  );

  const submitWithdrawal = useCallback(
    async (amountNaira: number, bankAccount: DemoBankAccount, reference: string) => {
      if (!supabase) return { ok: false, error: 'Secure withdrawals require a signed in account.' };
      const { data } = await supabase.auth.getSession();
      if (!data.session?.access_token) return { ok: false, error: 'Sign in again before withdrawing.' };
      try {
        const response = await fetch('/api/paystack/transfer', {
          method: 'POST',
          headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reference,
            payoutId: reference,
            amountNaira,
            bankName: bankAccount.bankName,
            bankCode: bankAccount.bankCode,
            accountNumber: bankAccount.accountNumber,
            accountName: bankAccount.accountName,
          }),
        });
        const result = await response.json().catch(() => ({})) as {
          error?: string; withdrawal?: { reference: string; status: string };
        };
        if (!response.ok) return { ok: false, error: result.error || 'Withdrawal could not be started.' };
        await refreshLiveWallet(data.session.user.id, data.session.user.email);
        return { ok: true, payoutId: result.withdrawal?.reference || reference,
          status: result.withdrawal?.status || 'submitted' };
      } catch {
        return { ok: false, error: 'Could not confirm withdrawal status. Check your payout history before retrying.' };
      }
    },
    [refreshLiveWallet],
  );

  const resolvePayout = useCallback(
    (payoutId: string, outcomeStatus: 'completed' | 'failed', reason?: string) => {
      const now = new Date().toISOString();
      const res = resolveWithdrawal(
        stateRef.current,
        payoutId,
        outcomeStatus,
        now,
        reason,
      );
      commitNext(res.nextState);
      return { ok: res.ok, error: res.error };
    },
    [commitNext],
  );

  const updateDefaultBankAccount = useCallback(
    (bankAccount: DemoBankAccount) => {
      const prev = stateRef.current;
      commitNext({
        ...prev,
        defaultBankAccount: { ...bankAccount },
      });
      if (supabase) {
        void supabase.auth.updateUser({
          data: { default_bank_account: bankAccount },
        });
      }
    },
    [commitNext],
  );

  const updateCatalogItem = useCallback(
    (id: string, patch: Partial<GiftCatalogItem>) => {
      const prev = stateRef.current;
      commitNext({
        ...prev,
        catalog: prev.catalog.map((item) =>
          item.id === id ? { ...item, ...patch } : item,
        ),
      });
    },
    [commitNext],
  );

  const setSeasonalConfig = useCallback(
    (collection: CollectionId, enabled: boolean) => {
      const prev = stateRef.current;
      commitNext({
        ...prev,
        activeSeasonalCollection: collection,
        seasonalDropEnabled: enabled,
      });
    },
    [commitNext],
  );

  const updateUserProfile = useCallback(
    async (profile: { displayName?: string; username?: string }) => {
      const prev = stateRef.current;
      const cleanUsername = profile.username
        ? profile.username.trim().replace(/^@/, '').toLowerCase()
        : undefined;
      const cleanName = profile.displayName?.trim() || prev.signedInName;

      if (supabase) {
          const { error } = await supabase.auth.updateUser({
            data: {
              ...(cleanUsername ? { username: cleanUsername } : {}),
              ...(cleanName ? { display_name: cleanName, full_name: cleanName } : {}),
            },
          });
          if (error) throw error;
      }

      commitNext({ ...stateRef.current, signedInName: cleanName });

      if (cleanUsername && prev.signedInEmail) {
        cacheUsername(prev.signedInEmail, cleanUsername);
      }
    },
    [commitNext],
  );

  const currentWallet = useMemo(
    () => ensureWallet(state.walletsByEmail, state.signedInEmail),
    [state.walletsByEmail, state.signedInEmail],
  );

  const value = useMemo<ShowmeloveContextValue>(
    () => ({
      state,
      currentWallet,
      sprayEarnings,
      switchRole,
      signInDemoEmail,
      resetDemo,
      submitCheckout,
      purchaseLoveCoins,
      sprayLoveCoins,
      markGiftRevealed,
      claimGift,
      getGiftById,
      resolveGiftAsync,
      submitWithdrawal,
      resolvePayout,
      updateDefaultBankAccount,
      updateCatalogItem,
      setSeasonalConfig,
      updateUserProfile,
      refreshLiveWallet,
    }),
    [
      state,
      currentWallet,
      sprayEarnings,
      switchRole,
      signInDemoEmail,
      resetDemo,
      submitCheckout,
      purchaseLoveCoins,
      sprayLoveCoins,
      markGiftRevealed,
      claimGift,
      getGiftById,
      resolveGiftAsync,
      submitWithdrawal,
      resolvePayout,
      updateDefaultBankAccount,
      updateCatalogItem,
      setSeasonalConfig,
      updateUserProfile,
      refreshLiveWallet,
    ],
  );

  return <ShowmeloveContext.Provider value={value}>{children}</ShowmeloveContext.Provider>;
}

export function useShowmelove() {
  const ctx = useContext(ShowmeloveContext);
  if (!ctx) {
    throw new Error('useShowmelove must be used inside ShowmeloveProvider');
  }
  return ctx;
}

