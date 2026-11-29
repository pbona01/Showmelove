function json(res: any, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing server environment variable: ${name}`);
  return value;
}

const number = (value: unknown) => Number(value || 0);

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });

  try {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return json(res, 401, { error: 'Sign in as Super Admin first.' });

    const base = required('SUPABASE_URL').replace(/\/$/, '');
    const publishable = process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || '';
    const secret = required('SUPABASE_SECRET_KEY');
    if (!publishable) throw new Error('Missing server environment variable: SUPABASE_PUBLISHABLE_KEY');

    const userResponse = await fetch(`${base}/auth/v1/user`, {
      headers: { apikey: publishable, Authorization: `Bearer ${token}` },
    });
    if (!userResponse.ok) return json(res, 401, { error: 'Your session has expired. Sign in again.' });
    const user = (await userResponse.json()) as { id: string; email?: string };

    const adminHeaders = {
      apikey: secret,
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    };

    // 1. Verify super_admin role & master_wallet_settings authorization
    const [rolesRes, settingsRes] = await Promise.all([
      fetch(`${base}/rest/v1/user_roles?user_id=eq.${encodeURIComponent(user.id)}&select=role`, { headers: adminHeaders }),
      fetch(`${base}/rest/v1/master_wallet_settings?singleton=eq.true&select=authorized_super_admin_id`, { headers: adminHeaders }),
    ]);

    const roles = (await rolesRes.json()) as Array<{ role: string }>;
    const settings = (await settingsRes.json()) as Array<{ authorized_super_admin_id: string | null }>;

    if (!roles[0] || roles[0].role !== 'super_admin') {
      return json(res, 403, { error: 'Only Super Admin can withdraw from the Master Wallet.' });
    }
    if (!settings[0] || settings[0].authorized_super_admin_id !== user.id) {
      return json(res, 403, { error: 'This account is not the designated Master Wallet withdrawal owner.' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const amountNaira = Math.floor(Number(body.amountNaira || 0));
    const bankName = String(body.bankName || '').trim();
    const bankCode = String(body.bankCode || '').trim();
    const accountNumber = String(body.accountNumber || '').replace(/\D/g, '');
    const accountName = String(body.accountName || '').trim();

    if (!Number.isFinite(amountNaira) || amountNaira < 100) {
      return json(res, 400, { error: 'Minimum Master Wallet withdrawal is ₦100.' });
    }
    if (accountNumber.length !== 10 || !bankCode || !bankName || !accountName) {
      return json(res, 400, { error: 'Provide a valid 10-digit NUBAN, bank name, and resolved account name.' });
    }

    // 2. Compute live withdrawable Master Wallet balance
    const [feesRes, withdrawalsRes] = await Promise.all([
      fetch(`${base}/rest/v1/platform_fee_transactions?select=net_profit_naira,coins`, { headers: adminHeaders }),
      fetch(`${base}/rest/v1/master_wallet_withdrawals?select=amount_naira,status`, { headers: adminHeaders }),
    ]);

    const allFees = (await feesRes.json()) as Array<any>;
    const allWithdrawals = (await withdrawalsRes.json()) as Array<any>;

    const grossProfit = allFees.reduce((sum, item) => sum + number(item.net_profit_naira ?? item.coins), 0);
    const paid = allWithdrawals
      .filter((w) => w.status === 'paid')
      .reduce((sum, w) => sum + number(w.amount_naira), 0);
    const pending = allWithdrawals
      .filter((w) => ['verification_pending', 'approved', 'processing'].includes(w.status))
      .reduce((sum, w) => sum + number(w.amount_naira), 0);
    const withdrawable = Math.max(0, grossProfit - paid - pending);

    if (amountNaira > withdrawable) {
      return json(res, 400, { error: `Requested amount exceeds available Master Wallet balance (₦${withdrawable.toLocaleString('en-NG')}).` });
    }

    const reference = `MWD_${Date.now()}_${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

    const insertRes = await fetch(`${base}/rest/v1/master_wallet_withdrawals`, {
      method: 'POST',
      headers: { ...adminHeaders, Prefer: 'return=representation' },
      body: JSON.stringify({
        requested_by: user.id,
        amount_naira: amountNaira,
        destination: { bankName, bankCode, accountNumber, accountName },
        status: 'verification_pending',
        reference,
      }),
    });

    if (!insertRes.ok) {
      const errText = await insertRes.text();
      throw new Error(`Unable to record withdrawal request: ${errText}`);
    }

    const created = await insertRes.json();

    await fetch(`${base}/rest/v1/admin_audit_logs`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        actor_id: user.id,
        action: 'MASTER_WALLET_WITHDRAWAL_REQUESTED',
        target_type: 'master_wallet_withdrawal',
        target_id: reference,
        metadata: { amountNaira, bankName, accountNumber: `****${accountNumber.slice(-4)}` },
      }),
    }).catch(() => {});

    return json(res, 200, { ok: true, withdrawal: created?.[0] || { reference, amount_naira: amountNaira, status: 'verification_pending' } });
  } catch (error) {
    return json(res, 500, { error: error instanceof Error ? error.message : 'Unable to process Master Wallet withdrawal.' });
  }
}
