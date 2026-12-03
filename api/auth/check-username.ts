function json(res: any, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });

  const rawUsername = String(req.query?.username || '').trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(rawUsername)) {
    return json(res, 400, { available: false, error: 'Username must be 3-20 letters, numbers, or underscores.' });
  }

  try {
    const base = process.env.SUPABASE_URL?.trim().replace(/\/$/, '');
    const secret = process.env.SUPABASE_SECRET_KEY?.trim();
    if (!base || !secret) {
      return json(res, 503, { available: false, error: 'Username availability is temporarily unavailable.' });
    }

    const headers = { apikey: secret, Authorization: `Bearer ${secret}` };
    // Supabase Auth is the source of truth for accounts created by this app.
    // The legacy profiles table is checked too, so an old Clerk-era username
    // can never be claimed by a new Supabase account.
    const profileResponse = await fetch(
      `${base}/rest/v1/profiles?username=ilike.${encodeURIComponent(rawUsername)}&select=id&limit=1`,
      { headers },
    );
    // Some live projects use Supabase Auth without the old profiles table.
    if (!profileResponse.ok && profileResponse.status !== 404) {
      return json(res, 503, { available: false, error: 'Username availability is temporarily unavailable.' });
    }
    const profileRows = profileResponse.ok
      ? (await profileResponse.json()) as Array<{ id: string }>
      : [];
    let existsInAuth = false;
    // Do not silently stop after the first thousand accounts. A name taken by
    // any account must be rejected, no matter when that account signed up.
    for (let page = 1; ; page += 1) {
      const authResponse = await fetch(`${base}/auth/v1/admin/users?page=${page}&per_page=1000`, { headers });
      if (!authResponse.ok) {
        return json(res, 503, { available: false, error: 'Username availability is temporarily unavailable.' });
      }
      const authData = (await authResponse.json()) as { users?: Array<{ user_metadata?: { username?: string } }> };
      const users = authData.users || [];
      if (users.some((user) => String(user.user_metadata?.username || '').trim().toLowerCase() === rawUsername)) {
        existsInAuth = true;
        break;
      }
      if (users.length < 1000) break;
    }

    return json(res, 200, { available: !existsInAuth && profileRows.length === 0 });
  } catch {
    // Never allow account creation when the check could not be completed.
    return json(res, 503, { available: false, error: 'Username availability is temporarily unavailable.' });
  }
}
