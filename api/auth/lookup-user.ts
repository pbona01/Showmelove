function reply(res: any, status: number, body: Record<string, unknown>) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, max-age=30');
  res.end(JSON.stringify(body));
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') return reply(res, 405, { error: 'Method not allowed' });
  const username = String(req.query?.username || '').trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(username)) return reply(res, 400, { error: 'Enter a valid username.' });

  const base = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!base || !secret) return reply(res, 503, { error: 'Recipient search is temporarily unavailable.' });

  try {
    const headers = { apikey: secret, Authorization: `Bearer ${secret}` };
    for (let page = 1; ; page += 1) {
      const response = await fetch(`${base}/auth/v1/admin/users?page=${page}&per_page=1000`, { headers });
      if (!response.ok) return reply(res, 503, { error: 'Recipient search is temporarily unavailable.' });
      const payload = (await response.json()) as { users?: Array<{ user_metadata?: Record<string, unknown>; email_confirmed_at?: string | null }> };
      const users = payload.users || [];
      const match = users.find((user) =>
        user.email_confirmed_at &&
        String(user.user_metadata?.username || '').trim().toLowerCase() === username,
      );
      if (match) {
        return reply(res, 200, {
          found: true,
          user: {
            username,
            displayName: String(match.user_metadata?.display_name || match.user_metadata?.full_name || username),
          },
        });
      }
      if (users.length < 1000) break;
    }
    return reply(res, 200, { found: false });
  } catch {
    return reply(res, 503, { error: 'Recipient search is temporarily unavailable.' });
  }
}
