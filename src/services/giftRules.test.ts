import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCheckoutSummary,
  calculateWithdrawalSummary,
  COIN_PACKAGES,
  ECONOMY_CONFIG,
  validateGiftAmount,
} from '../config/economy';
import { createInitialStoreState } from './seedData';

const TEST_BANK_ACCOUNT = {
  bankName: 'Test Bank',
  accountNumber: '0123456789',
  accountName: 'Test User',
};

function createTestStoreState() {
  const state = createInitialStoreState();
  const sampleGift: any = {
    id: 'sample',
    createdAt: '2026-11-16T10:00:00.000Z',
    checkoutAttemptId: 'chk_sample_test',
    senderName: 'Tunde',
    senderEmail: 'tunde@showmelove.ng',
    recipientName: 'Adaeze',
    recipientEmail: 'ada@showmelove.ng',
    promiseText: 'Enjoy your coffee!',
    emote: 'rose-petals',
    amountNaira: 5000,
    platformFeeNaira: 0,
    recipientEarningsNaira: 5000,
    hasVoiceNote: false,
    paymentMode: 'flutterwave_guest',
    snapshot: state.catalog[0],
    collectionId: 'evergreen',
    status: 'unclaimed',
  };
  const claimedSeedGift: any = {
    ...sampleGift,
    id: 'sml_seed_teddy_03',
    claimedAt: '2026-11-16T12:00:00.000Z',
    status: 'claimed',
  };
  state.gifts = [sampleGift, claimedSeedGift];
  state.walletsByEmail = {
    'ada@showmelove.ng': {
      loveCoinsBalance: 8000,
      availableEarningsNaira: 6000,
      reservedEarningsNaira: 0,
      coinTransactions: [],
      earningsTransactions: [],
    },
    'tunde@showmelove.ng': {
      loveCoinsBalance: 15000,
      availableEarningsNaira: 2000,
      reservedEarningsNaira: 0,
      coinTransactions: [],
      earningsTransactions: [],
    },
    'pbona717@gmail.com': {
      loveCoinsBalance: 500000,
      availableEarningsNaira: 0,
      reservedEarningsNaira: 0,
      coinTransactions: [],
      earningsTransactions: [],
    },
  };
  return state;
}
import {
  buyLoveCoins,
  claimGiftIdempotent,
  createPaidGiftIdempotent,
  getDefaultSenderName,
  getSentGiftsForViewer,
  getSentGiftStatus,
  markGiftRevealed,
  requestWithdrawal,
  resolveWithdrawal,
  settleDuePendingEarnings,
  settleLoveCoinSpray,
} from './giftRules';

test('economy config validates bounds and computes fee summary accurately', () => {
  assert.equal(validateGiftAmount(9).valid, false);
  assert.equal(validateGiftAmount(10).valid, true);
  assert.equal(validateGiftAmount(100_000).valid, true);
  assert.equal(validateGiftAmount(100_001).valid, false);

  assert.equal(ECONOMY_CONFIG.NAIRA_PER_LOVE_COIN, 1);
  assert.equal(ECONOMY_CONFIG.FUNDING_FEE_BPS, 700);
  assert.equal(ECONOMY_CONFIG.GUEST_GIFT_FEE_BPS, 850);
  assert.equal(ECONOMY_CONFIG.SPRAY_FEE_BPS, 300);

  const refSummary = calculateCheckoutSummary(1000);
  assert.equal(refSummary.amountPaidNaira, 1000);
  assert.equal(refSummary.loveCoinsNeeded, 1000);

  // Coin packages match reference tiers
  assert.deepEqual(
    COIN_PACKAGES.map((p) => p.coins),
    [93, 465, 930, 4650, 9300],
  );
  assert.equal(COIN_PACKAGES.find((p) => p.popular)?.coins, 930);
});

test('checkout is idempotent on double-click or refresh with same checkoutAttemptId', () => {
  const initial = createInitialStoreState();
  const giftItem = initial.catalog[1]; // Rose

  const draft = {
    checkoutAttemptId: 'chk_attempt_unique_123',
    giftId: 'sml_new_gift_123',
    createdAt: '2026-11-16T10:00:00.000Z',
    catalogItem: giftItem,
    senderName: 'Guest Sender',
    recipientName: 'Adaeze',
    recipientEmail: 'ada@showmelove.ng',
    promiseText: "Dinner's on me this weekend.",
    emote: 'rose-petals' as const,
    amountNaira: 4500,
    hasVoiceNote: true,
    voiceNoteSource: 'sample' as const,
    voiceNoteDurationSec: 5,
    paymentMode: 'flutterwave_guest' as const,
  };

  const first = createPaidGiftIdempotent(initial, draft);
  assert.equal(first.ok, true);
  assert.equal(first.alreadyProcessed, undefined);
  assert.equal(first.nextState.gifts.length, initial.gifts.length + 1);
  assert.equal(first.gift?.recipientEarningsNaira, 4117);
  assert.equal(first.gift?.platformFeeNaira, 383);
  assert.equal(first.gift?.promiseCardStyle, 'silk-crimson');

  const styled = createPaidGiftIdempotent(first.nextState, {
    ...draft,
    checkoutAttemptId: 'chk_attempt_styled_456',
    giftId: 'sml_styled_gift_456',
    promiseCardStyle: 'royal-plum',
  });
  assert.equal(styled.ok, true);
  assert.equal(styled.gift?.promiseCardStyle, 'royal-plum');

  const duplicate = createPaidGiftIdempotent(first.nextState, draft);
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.alreadyProcessed, true);
  assert.equal(duplicate.nextState.gifts.length, first.nextState.gifts.length);
});

test('unavailable gifts are rejected cleanly at checkout', () => {
  const initial = createInitialStoreState();
  const unavailableItem = { ...initial.catalog[0], available: false };

  const blocked = createPaidGiftIdempotent(initial, {
    checkoutAttemptId: 'chk_unavailable_1',
    giftId: 'sml_unavailable_1',
    createdAt: '2026-11-16T10:00:00.000Z',
    catalogItem: unavailableItem,
    senderName: 'Tunde',
    recipientName: 'Adaeze',
    recipientEmail: 'ada@showmelove.ng',
    promiseText: 'Hi',
    emote: 'heart-burst',
    amountNaira: 1000,
    hasVoiceNote: false,
    voiceNoteSource: 'none',
    paymentMode: 'flutterwave_guest',
  });

  assert.equal(blocked.ok, false);
  assert.match(blocked.error || '', /unavailable/i);
});

test('claiming verifies recipient email, handles wrong recipient, and prevents double credit', () => {
  const initial = createTestStoreState();
  const beforeEarnings = initial.walletsByEmail['ada@showmelove.ng'].availableEarningsNaira;
  const sampleGiftRewards = initial.gifts.find((g) => g.id === 'sample')!.recipientEarningsNaira;
  assert.equal(sampleGiftRewards, 5000); // 5,000 coins with 0% direct-gift fee = ₦5,000

  const wrongUser = claimGiftIdempotent(
    initial,
    'sample',
    'other@example.com',
    '2026-11-16T11:00:00.000Z',
  );
  assert.equal(wrongUser.ok, false);
  assert.equal(wrongUser.status, 'wrong_recipient');
  assert.equal(
    wrongUser.nextState.walletsByEmail['ada@showmelove.ng'].availableEarningsNaira,
    beforeEarnings,
  );

  const firstClaim = claimGiftIdempotent(
    initial,
    'sample',
    'ADA@showmelove.ng',
    '2026-11-17T11:01:00.000Z',
  );
  assert.equal(firstClaim.ok, true);
  assert.equal(firstClaim.status, 'claimed_now');
  assert.equal(
    firstClaim.nextState.walletsByEmail['ada@showmelove.ng'].availableEarningsNaira,
    beforeEarnings + sampleGiftRewards,
  );

  const secondClaim = claimGiftIdempotent(
    firstClaim.nextState,
    'sample',
    'ada@showmelove.ng',
    '2026-11-17T11:02:00.000Z',
  );
  assert.equal(secondClaim.ok, true);
  assert.equal(secondClaim.status, 'already_claimed');
  assert.equal(
    secondClaim.nextState.walletsByEmail['ada@showmelove.ng'].availableEarningsNaira,
    beforeEarnings + sampleGiftRewards,
  );
});

test('withdrawal calculates net summary, reserves funds, clears on completion, and refunds on failure', () => {
  const initial = createTestStoreState();
  const email = 'ada@showmelove.ng';
  const startAvailable = initial.walletsByEmail[email].availableEarningsNaira; // 6000

  const withdrawSummary = calculateWithdrawalSummary(2000);
  assert.equal(withdrawSummary.grossAmountNaira, 2000);
  assert.equal(withdrawSummary.netReceivedNaira, 2000 - withdrawSummary.payoutFeeNaira);

  const overLimit = requestWithdrawal(
    initial,
    email,
    startAvailable + 500,
    TEST_BANK_ACCOUNT,
    'pay_over',
    '2026-11-16T12:00:00.000Z',
  );
  assert.equal(overLimit.ok, false);

  const req = requestWithdrawal(
    initial,
    email,
    2500,
    TEST_BANK_ACCOUNT,
    'pay_1',
    '2026-11-16T12:01:00.000Z',
  );
  assert.equal(req.ok, true);
  assert.equal(req.payout?.netAmountNaira, calculateWithdrawalSummary(2500).netReceivedNaira);
  assert.equal(req.nextState.walletsByEmail[email].availableEarningsNaira, startAvailable - 2500);
  assert.equal(req.nextState.walletsByEmail[email].reservedEarningsNaira, 2500);

  const failed = resolveWithdrawal(
    req.nextState,
    'pay_1',
    'failed',
    '2026-11-16T12:02:00.000Z',
  );
  assert.equal(failed.ok, true);
  assert.equal(failed.nextState.walletsByEmail[email].availableEarningsNaira, startAvailable);
  assert.equal(failed.nextState.walletsByEmail[email].reservedEarningsNaira, 0);

  const req2 = requestWithdrawal(
    failed.nextState,
    email,
    2000,
    TEST_BANK_ACCOUNT,
    'pay_2',
    '2026-11-16T12:03:00.000Z',
  );
  const completed = resolveWithdrawal(
    req2.nextState,
    'pay_2',
    'completed',
    '2026-11-16T12:04:00.000Z',
  );
  assert.equal(completed.ok, true);
  assert.equal(completed.nextState.walletsByEmail[email].availableEarningsNaira, startAvailable - 2000);
  assert.equal(completed.nextState.walletsByEmail[email].reservedEarningsNaira, 0);
});

test('signed-in sender can buy Love Coins and spend coin balance', () => {
  const initial = createTestStoreState();
  const topup = buyLoveCoins(
    initial,
    'tunde@showmelove.ng',
    5000,
    'ctx_buy_1',
    '2026-11-16T12:10:00.000Z',
  );
  assert.equal(topup.ok, true);
  assert.equal(
    topup.nextState.walletsByEmail['tunde@showmelove.ng'].loveCoinsBalance,
    19650,
  );

  const spent = createPaidGiftIdempotent(topup.nextState, {
    checkoutAttemptId: 'chk_coin_spend_1',
    giftId: 'sml_coin_1',
    createdAt: '2026-11-16T12:11:00.000Z',
    catalogItem: topup.nextState.catalog[0],
    senderName: 'Tunde',
    senderEmail: 'tunde@showmelove.ng',
    recipientName: 'Adaeze',
    recipientEmail: 'ada@showmelove.ng',
    promiseText: 'Coffee treat!',
    emote: 'heart-burst',
    amountNaira: 1500,
    hasVoiceNote: false,
    voiceNoteSource: 'none',
    paymentMode: 'coin_balance',
  });
  assert.equal(spent.ok, true);
  assert.equal(
    spent.nextState.walletsByEmail['tunde@showmelove.ng'].loveCoinsBalance,
    18150,
  );
});

test('sent gift status transitions from Unclaimed to Revealed to Claimed and filters by viewer', () => {
  const initial = createTestStoreState();

  const sampleGift = initial.gifts.find((g) => g.id === 'sample')!;
  const claimedSeedGift = initial.gifts.find((g) => g.id === 'sml_seed_teddy_03')!;

  assert.equal(getSentGiftStatus(sampleGift), 'Unclaimed');
  assert.equal(getSentGiftStatus(claimedSeedGift), 'Claimed');

  const revealedState = markGiftRevealed(initial, 'sample', '2026-11-17T10:00:00.000Z');
  assert.equal(
    getSentGiftStatus(revealedState.gifts.find((g) => g.id === 'sample')!),
    'Revealed',
  );
  // Idempotent on second call
  assert.equal(
    markGiftRevealed(revealedState, 'sample', '2026-11-17T10:05:00.000Z'),
    revealedState,
  );

  const claimed = claimGiftIdempotent(
    revealedState,
    'sample',
    'ada@showmelove.ng',
    '2026-11-17T10:10:00.000Z',
  );
  assert.equal(
    getSentGiftStatus(claimed.nextState.gifts.find((g) => g.id === 'sample')!),
    'Claimed',
  );

  // Senders only see gifts they created; recipients only see gifts sent to them.
  const tundeSent = getSentGiftsForViewer(claimed.nextState.gifts, 'sender', 'tunde@showmelove.ng');
  assert.deepEqual(
    tundeSent.map((g) => g.id),
    ['sample', 'sml_seed_teddy_03'],
  );
  assert.equal(
    getSentGiftsForViewer(claimed.nextState.gifts, 'recipient', 'ada@showmelove.ng').length,
    0,
  );

  const guestSent = createPaidGiftIdempotent(claimed.nextState, {
    checkoutAttemptId: 'chk_guest_sent_test',
    giftId: 'sml_guest_sent_1',
    createdAt: '2026-11-17T11:00:00.000Z',
    catalogItem: claimed.nextState.catalog[0],
    senderName: 'Guest Friend',
    recipientName: 'Chidi',
    recipientEmail: 'chidi@example.ng',
    promiseText: 'Lunch is on me!',
    emote: 'heart-burst',
    amountNaira: 1500,
    hasVoiceNote: false,
    voiceNoteSource: 'none',
    paymentMode: 'flutterwave_guest',
  });
  const guestVisible = getSentGiftsForViewer(guestSent.nextState.gifts, 'guest', '');
  assert.deepEqual(
    guestVisible.map((g) => g.id),
    ['sml_guest_sent_1'],
  );
});

test('promise card sender default never uses signed-in recipient name', () => {
  assert.equal(getDefaultSenderName('recipient', 'Adaeze Okafor'), '');
  assert.equal(getDefaultSenderName('guest', ''), '');
  assert.equal(getDefaultSenderName('admin', 'Showmelove Admin'), '');
  assert.equal(getDefaultSenderName('sender', 'Tunde Balogun'), 'Tunde Balogun');
});


test('settleLoveCoinSpray requires a distinct recipient and never makes received sprays spendable', () => {
  const initial = createTestStoreState();
  const senderEmail = 'pbona717@gmail.com';
  const startBal = initial.walletsByEmail[senderEmail]?.loveCoinsBalance ?? 500000;

  // 1. Room spray with no recipient email specified
  const res1 = settleLoveCoinSpray(initial, {
    id: 'test_spray_1',
    createdAt: new Date().toISOString(),
    senderEmail,
    recipientEmail: '',
    layoutId: 'classic',
    grossCoins: 1000,
  });
  assert.equal(res1.ok, false);
  assert.equal(res1.nextState.walletsByEmail[senderEmail].loveCoinsBalance, startBal);

  // 2. Self spray (recipient === sender)
  const res2 = settleLoveCoinSpray(res1.nextState, {
    id: 'test_spray_2',
    createdAt: new Date().toISOString(),
    senderEmail,
    recipientEmail: senderEmail,
    layoutId: 'btc',
    grossCoins: 10000,
  });
  assert.equal(res2.ok, false);
  assert.equal(res2.nextState.walletsByEmail[senderEmail].loveCoinsBalance, startBal);

  const recipientEmail = 'ada@showmelove.ng';
  const recipientBalance = initial.walletsByEmail[recipientEmail].loveCoinsBalance;
  const valid = settleLoveCoinSpray(initial, {
    id: 'test_spray_valid',
    createdAt: new Date().toISOString(),
    senderEmail,
    recipientEmail,
    layoutId: 'classic',
    grossCoins: 1000,
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.nextState.walletsByEmail[senderEmail].loveCoinsBalance, startBal - 1000);
  assert.equal(valid.nextState.walletsByEmail[recipientEmail].loveCoinsBalance, recipientBalance);
  assert.equal(valid.nextState.walletsByEmail[recipientEmail].availableEarningsNaira,
    initial.walletsByEmail[recipientEmail].availableEarningsNaira);

  // 3. Spray exceeding MAX_SPRAY_COINS is rejected
  const resOver = settleLoveCoinSpray(res2.nextState, {
    id: 'test_spray_over',
    createdAt: new Date().toISOString(),
    senderEmail,
    recipientEmail: 'ada@showmelove.ng',
    layoutId: 'classic',
    grossCoins: ECONOMY_CONFIG.MAX_SPRAY_COINS + 1,
  });
  assert.equal(resOver.ok, false);
});

test('sprays accumulate in pending balance and both sprays and unopened gifts settle on next working day', () => {
  const initial = createTestStoreState();
  const adaStartAvail = initial.walletsByEmail['ada@showmelove.ng'].availableEarningsNaira;
  // Friday Nov 20, 2026 14:00 UTC -> next working day is Monday Nov 23, 2026 00:00 WAT (Nov 22 23:00 UTC)
  const fridayTs = '2026-11-20T14:00:00.000Z';

  // 1. Spray 1000 coins to Ada on Friday -> 970 coins go to Pending Balance (not withdrawable yet)
  const sprayed = settleLoveCoinSpray(initial, {
    id: 'spray_fri_1',
    createdAt: fridayTs,
    senderEmail: 'tunde@showmelove.ng',
    recipientEmail: 'ada@showmelove.ng',
    layoutId: 'classic',
    grossCoins: 1000,
  });
  assert.equal(sprayed.ok, true);
  assert.equal(sprayed.nextState.walletsByEmail['ada@showmelove.ng'].pendingEarningsNaira, 970);
  assert.equal(sprayed.nextState.walletsByEmail['ada@showmelove.ng'].availableEarningsNaira, adaStartAvail);

  // 2. Send a gift of 2000 to Ada on Friday (she does NOT open it)
  const gifted = createPaidGiftIdempotent(sprayed.nextState, {
    checkoutAttemptId: 'chk_fri_gift_1',
    giftId: 'gift_fri_1',
    createdAt: fridayTs,
    catalogItem: initial.catalog[0],
    senderName: 'Tunde',
    senderEmail: 'tunde@showmelove.ng',
    recipientName: 'Adaeze',
    recipientEmail: 'ada@showmelove.ng',
    promiseText: 'Happy Friday!',
    emote: 'heart-burst',
    amountNaira: 2000,
    hasVoiceNote: false,
    voiceNoteSource: 'none',
    paymentMode: 'flutterwave_guest',
  });
  assert.equal(gifted.ok, true);
  // 2000 * (1 - 0.085) = 1830; Pending = 970 + 1830 = 2800
  assert.equal(gifted.nextState.walletsByEmail['ada@showmelove.ng'].pendingEarningsNaira, 2800);

  // 3. On Saturday (weekend), Friday's spray + gift are still NOT settled (only prior Nov 16 gifts settle)
  const saturday = settleDuePendingEarnings(gifted.nextState, '2026-11-21T12:00:00.000Z');
  assert.equal(saturday.walletsByEmail['ada@showmelove.ng'].pendingEarningsNaira, 2800);
  assert.equal(saturday.walletsByEmail['ada@showmelove.ng'].availableEarningsNaira, adaStartAvail + 10000);

  // 4. On Monday at 9:00 AM WAT (08:00 UTC), still pending until 11:00 AM WAT (10:00 UTC)
  const mondayBefore11 = settleDuePendingEarnings(saturday, '2026-11-23T08:00:00.000Z');
  assert.equal(mondayBefore11.walletsByEmail['ada@showmelove.ng'].pendingEarningsNaira, 2800);

  // 5. On Monday at 11:00 AM WAT (10:00 UTC), BOTH Friday's spray + unopened gift settle automatically!
  const monday = settleDuePendingEarnings(mondayBefore11, '2026-11-23T10:00:00.000Z');
  assert.equal(monday.walletsByEmail['ada@showmelove.ng'].pendingEarningsNaira, 0);
  assert.equal(monday.walletsByEmail['ada@showmelove.ng'].availableEarningsNaira, adaStartAvail + 10000 + 2800);
});

test('security: anti-self-gifting blocks sending a gift to oneself and blocks sender from claiming own gift', () => {
  const initial = createTestStoreState();
  const userEmail = 'tunde@showmelove.ng';

  // 1. Sending gift where senderEmail === recipientEmail is rejected
  const selfGiftAttempt = createPaidGiftIdempotent(initial, {
    checkoutAttemptId: 'chk_self_gift_attack',
    giftId: 'sml_self_gift',
    createdAt: new Date().toISOString(),
    catalogItem: initial.catalog[0],
    senderName: 'Tunde',
    senderEmail: userEmail,
    recipientName: 'Tunde Self',
    recipientEmail: userEmail,
    promiseText: 'Dinner with myself',
    emote: 'heart-burst',
    amountNaira: 1000,
    hasVoiceNote: false,
    voiceNoteSource: 'none',
    paymentMode: 'coin_balance',
  });
  assert.equal(selfGiftAttempt.ok, false);
  assert.match(selfGiftAttempt.error || '', /cannot send a gift to yourself/i);

  // 2. Sender attempting to claim their own sent gift is rejected
  const validGiftCreation = createPaidGiftIdempotent(initial, {
    checkoutAttemptId: 'chk_valid_to_ada',
    giftId: 'sml_gift_ada',
    createdAt: new Date().toISOString(),
    catalogItem: initial.catalog[0],
    senderName: 'Tunde',
    senderEmail: userEmail,
    recipientName: 'Adaeze',
    recipientEmail: 'ada@showmelove.ng',
    promiseText: 'For Ada',
    emote: 'heart-burst',
    amountNaira: 1000,
    hasVoiceNote: false,
    voiceNoteSource: 'none',
    paymentMode: 'coin_balance',
  });
  assert.equal(validGiftCreation.ok, true);

  // If sender Tunde tries to claim the gift meant for Adaeze
  const senderClaimAttempt = claimGiftIdempotent(
    validGiftCreation.nextState,
    'sml_gift_ada',
    userEmail,
    new Date().toISOString(),
  );
  assert.equal(senderClaimAttempt.ok, false);
});

test('security: withdrawal enforces 10-digit NUBAN, blocks sender account wash, and tags high value for review', () => {
  const initial = createTestStoreState();
  const recipient = 'ada@showmelove.ng';

  // 1. Invalid NUBAN length rejection
  const invalidNuban = requestWithdrawal(
    initial,
    recipient,
    1000,
    {
      id: 'bad_bank',
      bankName: 'OPay',
      accountNumber: '12345', // Only 5 digits
      accountName: 'Adaeze Okafor',
    },
    'pay_bad_nuban',
    new Date().toISOString(),
  );
  assert.equal(invalidNuban.ok, false);
  assert.match(invalidNuban.error || '', /10-digit Nigerian NUBAN/);

  // 2. High-value withdrawal tagged for review
  const validHighValue = requestWithdrawal(
    initial,
    recipient,
    50000, // Available is 6000 by default, let's bump it first
    TEST_BANK_ACCOUNT,
    'pay_high_val',
    new Date().toISOString(),
  );
  // Default available is 6000, so 50000 will be over limit
  assert.equal(validHighValue.ok, false);

  // Normal valid withdrawal (<= ₦2,000,000 has low risk, automated)
  const validReq = requestWithdrawal(
    initial,
    recipient,
    2000,
    TEST_BANK_ACCOUNT,
    'pay_valid_nuban',
    new Date().toISOString(),
  );
  assert.equal(validReq.ok, true);
  assert.equal(validReq.payout?.bankAccount.accountNumber, '0123456789');
  assert.equal(validReq.payout?.riskLevel, 'low');

  // High value > ₦2,000,000 tagged for manual review
  const highWalletState = {
    ...initial,
    walletsByEmail: {
      ...initial.walletsByEmail,
      [recipient]: {
        ...initial.walletsByEmail[recipient],
        availableEarningsNaira: 5000000,
      },
    },
  };
  const highReq = requestWithdrawal(
    highWalletState,
    recipient,
    2500000,
    TEST_BANK_ACCOUNT,
    'pay_high_val',
    new Date().toISOString(),
  );
  assert.equal(highReq.ok, true);
  assert.equal(highReq.payout?.riskLevel, 'manual_review');
});
