// Kept self-contained deliberately: Vercel loads this as an isolated function.
async function settleFunding(
  supabaseUrl: string,
  supabaseSecret: string,
  reference: string,
  userId: string,
  amountNaira: number,
  gatewayFeeNaira: number,
): Promise<{ status: string; credited_coins: number; idempotent?: boolean }> {
  // Paystack can call both status and webhook. A single locked database
  // transaction must perform the credit, fee accounting and idempotency check.
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/settle_paystack_funding`, {
    method: 'POST',
    headers: {
      apikey: supabaseSecret,
      Authorization: `Bearer ${supabaseSecret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_reference: reference,
      p_user_id: userId,
      p_amount_naira: amountNaira,
      p_gateway_fee_naira: gatewayFeeNaira,
    }),
  });
  if (!response.ok) {
    throw new Error(`Funding settlement failed (${response.status}).`);
  }
  const result = await response.json() as {
    status?: string;
    credited_coins?: number;
    idempotent?: boolean;
  };
  if (result.status !== 'succeeded' || !Number.isFinite(Number(result.credited_coins))) {
    throw new Error('Funding settlement returned an invalid result.');
  }
  return {
    status: 'succeeded',
    credited_coins: Number(result.credited_coins),
    idempotent: Boolean(result.idempotent),
  };
}

async function settleDirectGift(
  supabaseUrl: string,
  supabaseSecret: string,
  payment: {
    reference?: string;
    amount?: number;
    fees?: number;
    customer?: { email?: string };
    metadata?: Record<string, any>;
  },
): Promise<{ status: string; gift_id: string; credited_coins: number; idempotent?: boolean }> {
  const reference = payment.reference || String(payment.metadata?.gift_id || `sml_ref_${Date.now()}`);
  const metadata = payment.metadata || {};
  const giftData = metadata.gift_data || {};
  const giftId = metadata.gift_id || giftData.giftId || reference;
  const amountNaira = Math.floor(Number(payment.amount) / 100);

  const recipientUsername = String(metadata.recipient_username || giftData.recipientUsername || '').replace(/^@/, '');
  const recipientEmail = String(metadata.recipient_email || giftData.recipientEmail || '').trim().toLowerCase();
  const recipientName = metadata.recipient_name || giftData.recipientName || (recipientUsername ? `@${recipientUsername}` : 'You');
  const senderName = metadata.sender_name || giftData.senderName || 'A Friend';
  const senderEmail = payment.customer?.email || giftData.senderEmail || undefined;

  if (!Number.isInteger(amountNaira) || amountNaira < 1) {
    throw new Error('Invalid verified gift amount.');
  }
  // A direct gift is a recipient earning, never spendable Love Coins.
  // The database performs the gift write, pending credit and fee ledger atomically.
  const giftPayload = {
    id: giftId,
    checkout_attempt_id: reference,
    sender_name: senderName,
    sender_email: senderEmail || null,
    recipient_name: recipientName,
    recipient_email: recipientEmail || null,
    promise_text: giftData.promiseText || 'Showing you love',
    message_text: giftData.messageText || null,
    emote: giftData.emote || 'heart-burst',
    amount_naira: amountNaira,
    coins_spent: amountNaira,
    has_voice_note: Boolean(giftData.hasVoiceNote),
    voice_note_source: giftData.voiceNoteSource || 'none',
    voice_note_duration_sec: giftData.voiceNoteDurationSec || null,
    voice_note_url: giftData.voiceNoteUrl || null,
    snapshot: giftData.snapshot || giftData.catalogItem || null,
  };
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/settle_paystack_direct_gift`, {
    method: 'POST',
    headers: {
      apikey: supabaseSecret,
      Authorization: `Bearer ${supabaseSecret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_reference: reference,
      p_amount_naira: amountNaira,
      p_gateway_fee_naira: Math.max(0, Math.floor(Number(payment.fees || 0) / 100)),
      p_gift: giftPayload,
    }),
  });
  if (!response.ok) {
    throw new Error(`Direct gift settlement failed (${response.status}).`);
  }
  const result = await response.json() as {
    status?: string; gift_id?: string; credited_coins?: number; idempotent?: boolean;
  };
  if (result.status !== 'succeeded' || !Number.isFinite(Number(result.credited_coins))) {
    throw new Error('Direct gift settlement returned an invalid result.');
  }
  return {
    status: 'succeeded',
    gift_id: String(result.gift_id),
    credited_coins: Number(result.credited_coins),
    idempotent: Boolean(result.idempotent),
  };
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }

  let reference = String(req.query?.reference || '');
  if (!reference && req.url) {
    try {
      const parsed = new URL(req.url, 'https://showmelove.fun');
      reference = parsed.searchParams.get('reference') || '';
    } catch {
      // Ignore URL parse error
    }
  }

  if (!reference) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'Missing reference' }));
  }

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const supabaseSecret = (process.env.SUPABASE_SECRET_KEY || '').trim();
  const paystackSecret = (process.env.PAYSTACK_SECRET_KEY || '').trim();

  const send = (status: number, data: any) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(data));
  };

  try {
    // 1. Check if payment_events already has a settled record
    if (supabaseUrl && supabaseSecret) {
      try {
        const dbRes = await fetch(
          `${supabaseUrl}/rest/v1/payment_events?reference=eq.${encodeURIComponent(reference)}&select=status,credited_coins,user_id&limit=1`,
          {
            headers: {
              apikey: supabaseSecret,
              Authorization: `Bearer ${supabaseSecret}`,
            },
          },
        );
        if (dbRes.ok) {
          const rows = (await dbRes.json()) as Array<{ status: string; credited_coins?: number }>;
          if (rows[0]?.status === 'succeeded') {
            return send(200, {
              status: 'succeeded',
              credited_coins: rows[0].credited_coins,
              alreadySettled: true,
            });
          }
        }
      } catch {
        // Fall through to Paystack verification
      }
    }

    // 2. If not yet settled in DB, verify directly with Paystack API
    if (paystackSecret) {
      const verifyRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          headers: { Authorization: `Bearer ${paystackSecret}` },
        },
      );

      const verifyData = (await verifyRes.json()) as {
        status?: boolean;
        message?: string;
        data?: {
          status?: string;
          reference?: string;
          amount?: number;
          fees?: number;
          gateway_response?: string;
          metadata?: { showmelove_user_id?: string };
          customer?: { email?: string };
        };
      };

      const payment = verifyData.data;

      if (verifyRes.ok && verifyData.status && payment &&
          payment.reference === reference && Number.isInteger(payment.amount) &&
          Number(payment.amount) > 0) {
        if (payment.status === 'success') {
          // DIRECT GIFT SETTLEMENT
          if ((payment.metadata as any)?.payment_type === 'direct_gift') {
            if (supabaseUrl && supabaseSecret) {
              const settlement = await settleDirectGift(supabaseUrl, supabaseSecret, payment);
              return send(200, {
                status: 'succeeded',
                paymentType: 'direct_gift',
                giftId: settlement.gift_id,
                credited_coins: settlement.credited_coins,
                settledLive: true,
              });
            }
            return send(200, { status: 'pending', pendingDbSettlement: true });
          }

          let userId = payment.metadata?.showmelove_user_id;

          // Fallback: If showmelove_user_id is missing in metadata, resolve user from authorization header or email
          if (!userId && supabaseUrl) {
            const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
            if (token) {
              const publishableKey = (
                process.env.SUPABASE_PUBLISHABLE_KEY ||
                process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
                ''
              ).trim();
              if (publishableKey) {
                const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
                  headers: { apikey: publishableKey, Authorization: `Bearer ${token}` },
                });
                if (userRes.ok) {
                  const u = (await userRes.json()) as { id?: string };
                  if (u?.id) userId = u.id;
                }
              }
            }
          }

          if (!userId && payment.customer?.email && supabaseUrl && supabaseSecret) {
            try {
              const adminRes = await fetch(
                `${supabaseUrl}/auth/v1/admin/users?email=${encodeURIComponent(payment.customer.email)}`,
                {
                  headers: { apikey: supabaseSecret, Authorization: `Bearer ${supabaseSecret}` },
                },
              );
              if (adminRes.ok) {
                const data = (await adminRes.json()) as { users?: Array<{ id: string }> };
                if (data.users?.[0]?.id) userId = data.users[0].id;
              }
            } catch {
              // Ignore admin lookup error
            }
          }

          if (userId && supabaseUrl && supabaseSecret) {
            const amountNaira = Math.floor(Number(payment.amount || 0) / 100);
            const settlement = await settleFunding(
              supabaseUrl,
              supabaseSecret,
              payment.reference || reference,
              userId,
              amountNaira,
              Math.max(0, Math.floor(Number(payment.fees || 0) / 100)),
            );

            return send(200, {
              status: 'succeeded',
              credited_coins: settlement.credited_coins,
              settledLive: true,
            });
          }

          return send(200, { status: 'pending', pendingDbSettlement: true });
        } else if (payment.status === 'failed' || payment.status === 'reversed') {
          return send(200, { status: 'failed', message: payment.gateway_response || 'Payment declined' });
        } else {
          return send(200, { status: 'pending', paystackStatus: payment.status });
        }
      }
    }

    return send(200, { status: 'pending' });
  } catch (err) {
    return send(200, { status: 'pending', error: err instanceof Error ? err.message : 'Unknown error' });
  }
}
