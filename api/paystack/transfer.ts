import crypto from 'crypto';

type Row = { reference: string; user_id: string; amount_coins: number; bank_code: string;
  bank_name: string; account_number: string; account_name: string; recipient_code: string;
  transfer_code: string | null; status: string; failure_reason: string | null;
  created_at: string; settled_at: string | null };

function reply(res: any, status: number, body: Record<string, unknown>) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export default async function handler(req: any, res: any) {
  if (!['GET', 'POST'].includes(req.method)) return reply(res, 405, { error: 'Method not allowed' });
  const base = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const secret = (process.env.SUPABASE_SECRET_KEY || '').trim();
  const publishable = (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();
  const paystack = (process.env.PAYSTACK_SECRET_KEY || '').trim();
  if (!base || !secret || !publishable || !paystack) return reply(res, 503, { error: 'Withdrawal service is not configured.' });
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return reply(res, 401, { error: 'Sign in to withdraw.' });
  const auth = await fetch(`${base}/auth/v1/user`, {
    headers: { apikey: publishable, Authorization: `Bearer ${token}` },
  }).catch(() => null);
  if (!auth?.ok) return reply(res, 401, { error: 'Your session expired. Sign in again.' });
  const user = await auth.json() as { id?: string; email_confirmed_at?: string };
  if (!user.id || !user.email_confirmed_at) return reply(res, 403, { error: 'Verify your email before withdrawing.' });
  const dbHeaders = { apikey: secret, Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' };
  const payHeaders = { Authorization: `Bearer ${paystack}`, 'Content-Type': 'application/json' };
  const rpc = async (name: string, body: Record<string, unknown>) => {
    const response = await fetch(`${base}/rest/v1/rpc/${name}`, {
      method: 'POST', headers: dbHeaders, body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Withdrawal settlement unavailable (${response.status}).`);
    return response.json();
  };
  const rows = async (reference?: string): Promise<Row[]> => {
    const query = reference
      ? `reference=eq.${encodeURIComponent(reference)}&user_id=eq.${user.id}`
      : `user_id=eq.${user.id}&order=created_at.desc&limit=50`;
    const response = await fetch(`${base}/rest/v1/user_withdrawals?${query}&select=*`, { headers: dbHeaders });
    if (!response.ok) throw new Error('Could not load withdrawal history.');
    return response.json() as Promise<Row[]>;
  };
  const reconcile = async (row: Row) => {
    if (!['reserved', 'submitted', 'approval_required'].includes(row.status)) return;
    const response = await fetch(`https://api.paystack.co/transfer/verify/${encodeURIComponent(row.reference)}`, {
      headers: payHeaders,
    }).catch(() => null);
    if (!response?.ok) return;
    const body = await response.json() as { status?: boolean; data?: { status?: string; reference?: string; transfer_code?: string } };
    if (!body.status || body.data?.reference !== row.reference) return;
    const status = body.data.status;
    if (status === 'success' || status === 'failed' || status === 'reversed') {
      await rpc('update_user_withdrawal', { p_reference: row.reference,
        p_status: status === 'success' ? 'paid' : status,
        p_transfer_code: body.data.transfer_code || null });
    }
  };

  try {
    if (req.method === 'GET') {
      let list = await rows();
      await Promise.allSettled(list.filter((row) => ['reserved', 'submitted', 'approval_required'].includes(row.status)).slice(0, 3).map(reconcile));
      list = await rows();
      return reply(res, 200, { ok: true, withdrawals: list });
    }
    const input = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const amount = Number(input.amountNaira);
    const accountNumber = String(input.accountNumber || '').trim();
    const bankCode = String(input.bankCode || '').trim();
    const bankName = String(input.bankName || '').trim().slice(0, 100);
    const reference = String(input.reference || `wd_${crypto.randomUUID().replace(/-/g, '')}`);
    if (!Number.isInteger(amount) || amount < 100 || amount > 2_000_000 ||
        !/^\d{10}$/.test(accountNumber) || !/^\d{2,6}$/.test(bankCode) ||
        !/^wd_[a-f0-9]{32}$/.test(reference)) {
      return reply(res, 400, { error: 'Enter a valid amount (100–2,000,000 Love Coins) and bank account.' });
    }
    const existing = (await rows(reference))[0];
    if (existing && (existing.amount_coins !== amount || existing.account_number !== accountNumber || existing.bank_code !== bankCode)) {
      return reply(res, 409, { error: 'This withdrawal reference belongs to another request.' });
    }
    if (existing) {
      await reconcile(existing);
      const latest = (await rows(reference))[0];
      if (latest.status === 'failed' || latest.status === 'reversed') {
        return reply(res, 422, { error: 'This transfer failed and your balance was returned. Start a new withdrawal.' });
      }
      if (latest.status !== 'reserved') return reply(res, 200, { ok: true, withdrawal: latest });
    }
    let recipientCode: string | undefined = existing?.recipient_code;
    if (!recipientCode) {
      const verification = await fetch(
        `https://api.paystack.co/bank/resolve?account_number=${accountNumber}&bank_code=${bankCode}`,
        { headers: payHeaders },
      );
      const verified = await verification.json() as { status?: boolean; message?: string;
        data?: { account_number?: string; account_name?: string } };
      if (!verification.ok || !verified.status || verified.data?.account_number !== accountNumber ||
          !verified.data.account_name) return reply(res, 422, { error: verified.message || 'Could not verify bank account.' });
      const created = await fetch('https://api.paystack.co/transferrecipient', {
        method: 'POST', headers: payHeaders,
        body: JSON.stringify({ type: 'nuban', name: verified.data.account_name,
          account_number: accountNumber, bank_code: bankCode, currency: 'NGN' }),
      });
      const recipient = await created.json() as { status?: boolean; message?: string; data?: { recipient_code?: string } };
      recipientCode = recipient.data?.recipient_code;
      if (!created.ok || !recipient.status || !recipientCode) {
        return reply(res, 422, { error: recipient.message || 'Could not create bank recipient.' });
      }
      await rpc('reserve_user_withdrawal', { p_reference: reference, p_user_id: user.id,
        p_amount_coins: amount, p_bank_code: bankCode, p_bank_name: bankName,
        p_account_number: accountNumber, p_account_name: verified.data.account_name,
        p_recipient_code: recipientCode });
    }
    const transferResponse = await fetch('https://api.paystack.co/transfer', {
      method: 'POST', headers: payHeaders,
      body: JSON.stringify({ source: 'balance', amount: amount * 100,
        recipient: recipientCode, reference, reason: 'Showmelove Gifted Rewards withdrawal' }),
    }).catch(() => null);
    if (!transferResponse) return reply(res, 202, { ok: true, pending: true, reference,
      message: 'We are checking the transfer status. Your withdrawal is safely reserved.' });
    const transfer = await transferResponse.json().catch(() => ({})) as { status?: boolean; message?: string;
      data?: { status?: string; reference?: string; transfer_code?: string } };
    if (!transferResponse.ok || !transfer.status) {
      const current = (await rows(reference))[0];
      await reconcile(current);
      const checked = (await rows(reference))[0];
      if (checked.status === 'failed' || checked.status === 'reversed') {
        return reply(res, 422, { error: transfer.message || 'Transfer could not be completed. Your balance was returned.' });
      }
      if (checked.status === 'paid') return reply(res, 200, { ok: true, withdrawal: checked });
      if (transferResponse.status >= 400 && transferResponse.status < 500 && checked.status === 'reserved') {
        await rpc('update_user_withdrawal', {
          p_reference: reference,
          p_status: 'failed',
          p_failure_reason: transfer.message || 'Transfer rejected by Paystack.',
        });
        return reply(res, 422, { error: transfer.message || 'Transfer rejected by Paystack. Your balance was returned.' });
      }
      return reply(res, 202, { ok: true, pending: true, reference,
        message: transfer.message || 'Transfer status is being checked. Your balance remains reserved.' });
    }
    if (transfer.data?.reference !== reference) throw new Error('Transfer reference mismatch.');
    const status = transfer.data.status === 'otp' ? 'approval_required'
      : transfer.data.status === 'success' ? 'paid'
      : transfer.data.status === 'failed' || transfer.data.status === 'reversed'
        ? transfer.data.status : 'submitted';
    try {
      await rpc('update_user_withdrawal', { p_reference: reference, p_status: status,
        p_transfer_code: transfer.data.transfer_code || null });
    } catch (error) {
      // A webhook can settle the request before this response is processed.
      const latest = (await rows(reference))[0];
      if (!['paid', 'failed', 'reversed'].includes(latest.status)) throw error;
    }
    const latest = (await rows(reference))[0];
    if (latest.status === 'failed' || latest.status === 'reversed') {
      return reply(res, 422, { error: 'Transfer failed. Your reserved balance was returned.' });
    }
    return reply(res, 200, { ok: true, withdrawal: latest });
  } catch (error) {
    return reply(res, 503, { error: error instanceof Error ? error.message : 'Withdrawal unavailable. Please try again.' });
  }
}
