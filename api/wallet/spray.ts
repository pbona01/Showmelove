import crypto from 'crypto';

function reply(res: any, status: number, body: Record<string, unknown>) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing server environment variable: ${name}`);
  return value;
}

async function currentUser(accessToken: string, base: string, key: string) {
  const response = await fetch(`${base}/auth/v1/user`, {
    headers: { apikey: key, Authorization: `Bearer ${accessToken}` },
  });
  return response.ok ? response.json() as Promise<{ id: string; email?: string }> : null;
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return reply(res, 405, { error: 'Method not allowed' });

  try {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return reply(res, 401, { error: 'Sign in before spraying Love Coins.' });

    const recipient = String(req.body?.recipient || '').trim().replace(/^@/, '').toLowerCase();
    const coins = Math.floor(Number(req.body?.coins));
    const layoutId = String(req.body?.layoutId || 'classic');
    const reference = String(req.body?.reference || `spr_${crypto.randomUUID().replace(/-/g, '')}`);

    if (!recipient || recipient.length > 120) return reply(res, 400, { error: 'Choose a valid Showmelove recipient.' });
    if (!Number.isInteger(coins) || coins < 1 || coins > 100000) return reply(res, 400, { error: 'Enter a valid spray amount.' });
    if (!['classic', 'waso', 'figo', 'usd', 'btc'].includes(layoutId)) return reply(res, 400, { error: 'Choose a valid spray theme.' });

    const base = required('SUPABASE_URL').replace(/\/$/, '');
    const publishable = process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || '';
    const secret = required('SUPABASE_SECRET_KEY');
    if (!publishable) throw new Error('Missing server environment variable: SUPABASE_PUBLISHABLE_KEY');

    const sender = await currentUser(token, base, publishable);
    if (!sender?.id) return reply(res, 401, { error: 'Your sign-in session has expired. Sign in again.' });

    const adminHeaders = { apikey: secret, Authorization: `Bearer ${secret}` };
    const usersResponse = await fetch(`${base}/auth/v1/admin/users?page=1&per_page=1000`, { headers: adminHeaders });
    if (!usersResponse.ok) throw new Error('Could not look up the spray recipient.');
    const users = ((await usersResponse.json()) as { users?: Array<any> }).users || [];

    const receiver = users.find((user: any) => {
      const email = String(user.email || '').toLowerCase();
      const username = String(user.user_metadata?.username || '').toLowerCase();
      return email === recipient || username === recipient;
    });

    if (!receiver?.id) return reply(res, 404, { error: 'That Showmelove user could not be found.' });
    if (receiver.id === sender.id) return reply(res, 400, { error: 'You cannot spray your own account.' });

    const settlementResponse = await fetch(`${base}/rest/v1/rpc/settle_love_coin_spray`, {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        p_reference: reference,
        p_sender_id: sender.id,
        p_recipient_id: receiver.id,
        p_gross_coins: coins,
        p_layout_id: layoutId,
      }),
    });

    const settlement = await settlementResponse.json().catch(() => ({})) as {
      status?: string;
      fee_coins?: number;
      recipient_coins?: number;
      message?: string;
    };
    if (!settlementResponse.ok || settlement.status !== 'succeeded') {
      return reply(res, 400, { error: settlement.message || 'Spray could not be settled. Your coins were not moved.' });
    }

    return reply(res, 200, {
      ok: true,
      reference,
      recipientCoins: Number(settlement.recipient_coins || 0),
      feeCoins: Number(settlement.fee_coins || 0),
    });
  } catch (error) {
    return reply(res, 500, { error: error instanceof Error ? error.message : 'Spray settlement is temporarily unavailable.' });
  }
}
