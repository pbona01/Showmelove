/**
 * Secure, authenticated, balance-locked Paystack user bank payout endpoint.
 * 1. Verifies the user's Supabase JWT (`Authorization: Bearer <token>`).
 * 2. Reserves & locks the user's withdrawable balance via `reserve_user_withdrawal` RPC.
 * 3. For payouts <= ₦2,000,000, creates a Paystack NUBAN recipient & dispatches transfer.
 * 4. Calls `finalize_user_withdrawal` (`paid` or `failed` with automatic refund).
 */
function reply(res: any, status: number, body: Record<string, unknown>) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing server environment variable: ${name}`);
  return value;
}

async function callRpc(
  base: string,
  secret: string,
  fnName: string,
  payload: Record<string, unknown>,
) {
  const res = await fetch(`${base}/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    headers: {
      apikey: secret,
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return reply(res, 405, { ok: false, error: 'Method not allowed' });

  try {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) {
      return reply(res, 401, { ok: false, error: 'Sign in before requesting a bank withdrawal.' });
    }

    const base = required('SUPABASE_URL').replace(/\/$/, '');
    const publishable = process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || '';
    const secret = required('SUPABASE_SECRET_KEY');
    const paystackSecret = required('PAYSTACK_SECRET_KEY');
    if (!publishable) throw new Error('Missing server environment variable: SUPABASE_PUBLISHABLE_KEY');

    // Verify signed-in user via Supabase Auth
    const userRes = await fetch(`${base}/auth/v1/user`, {
      headers: { apikey: publishable, Authorization: `Bearer ${token}` },
    });
    if (!userRes.ok) {
      return reply(res, 401, { ok: false, error: 'Your sign-in session has expired. Sign in again.' });
    }
    const user = (await userRes.json()) as { id?: string; email?: string };
    if (!user?.id) {
      return reply(res, 401, { ok: false, error: 'Invalid user session.' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const reference = String(body.payoutId || `wd_${Date.now()}`).trim().slice(0, 100);
    const amountNaira = Math.round(Number(body.amountNaira || 0));
    const accountNumber = String(body.accountNumber || '').trim().replace(/\D/g, '');
    const bankCode = String(body.bankCode || '').trim();
    const bankName = String(body.bankName || 'Nigerian Bank').trim();
    const accountName = String(body.accountName || '').trim();

    if (!Number.isInteger(amountNaira) || amountNaira < 100) {
      return reply(res, 400, { ok: false, error: 'Minimum withdrawal is ₦100.' });
    }
    if (accountNumber.length !== 10 || !bankCode || !accountName) {
      return reply(res, 400, { ok: false, error: 'Complete bank name, 10-digit NUBAN, and account name are required.' });
    }

    // Atomically verify and reserve withdrawable balance in Postgres
    const reserve = await callRpc(base, secret, 'reserve_user_withdrawal', {
      p_reference: reference,
      p_user_id: user.id,
      p_gross_amount_naira: amountNaira,
      p_bank_code: bankCode,
      p_bank_name: bankName,
      p_account_number: accountNumber,
      p_account_name: accountName,
    });

    if (!reserve.ok || !reserve.data?.ok) {
      return reply(res, 400, {
        ok: false,
        error: String(reserve.data?.message || 'Insufficient Available to withdraw balance.'),
      });
    }

    // High-value withdrawals (> ₦2,000,000) stay in pending_review for Super Admin
    if (reserve.data.status === 'pending_review') {
      return reply(res, 200, {
        ok: true,
        status: 'pending_review',
        reference,
      });
    }

    const netNaira = Number(reserve.data.net_amount_naira || amountNaira);
    const paystackHeaders = {
      Authorization: `Bearer ${paystackSecret}`,
      'Content-Type': 'application/json',
    };

    // 1. Create Paystack Transfer Recipient
    const recipientRes = await fetch('https://api.paystack.co/transferrecipient', {
      method: 'POST',
      headers: paystackHeaders,
      body: JSON.stringify({
        type: 'nuban',
        name: accountName,
        account_number: accountNumber,
        bank_code: bankCode,
        currency: 'NGN',
      }),
    });
    const recipientJson = (await recipientRes.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: { recipient_code?: string };
    };

    if (!recipientRes.ok || !recipientJson.status || !recipientJson.data?.recipient_code) {
      const reason = recipientJson.message || 'Could not register bank recipient with Paystack.';
      await callRpc(base, secret, 'finalize_user_withdrawal', {
        p_reference: reference,
        p_status: 'failed',
        p_failure_reason: reason,
      });
      return reply(res, 400, { ok: false, error: reason });
    }

    // 2. Initiate Paystack Transfer (amount in kobo)
    const transferRes = await fetch('https://api.paystack.co/transfer', {
      method: 'POST',
      headers: paystackHeaders,
      body: JSON.stringify({
        source: 'balance',
        amount: netNaira * 100,
        recipient: recipientJson.data.recipient_code,
        reference,
        reason: `Showmelove payout (${reference})`,
      }),
    });
    const transferJson = (await transferRes.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: { transfer_code?: string; status?: string };
    };

    if (!transferRes.ok || !transferJson.status) {
      const reason = transferJson.message || 'Paystack transfer could not be dispatched.';
      await callRpc(base, secret, 'finalize_user_withdrawal', {
        p_reference: reference,
        p_status: 'failed',
        p_failure_reason: reason,
      });
      return reply(res, 502, { ok: false, error: reason });
    }

    await callRpc(base, secret, 'finalize_user_withdrawal', {
      p_reference: reference,
      p_status: 'paid',
      p_transfer_code: transferJson.data?.transfer_code || null,
    });

    return reply(res, 200, {
      ok: true,
      status: 'paid',
      reference,
      transferCode: transferJson.data?.transfer_code || null,
    });
  } catch (error) {
    return reply(res, 500, {
      ok: false,
      error: error instanceof Error ? error.message : 'Withdrawal service is temporarily unavailable.',
    });
  }
}
