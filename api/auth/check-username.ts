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
      // Fallback gracefully if server keys aren't configured locally
      return json(res, 200, { available: true });
    }

    const response = await fetch(
      `${base}/rest/v1/profiles?username=eq.${encodeURIComponent(rawUsername)}&select=id&limit=1`,
      {
        headers: {
          apikey: secret,
          Authorization: `Bearer ${secret}`,
        },
      },
    );

    if (!response.ok) {
      return json(res, 200, { available: true });
    }

    const rows = (await response.json()) as Array<{ id: string }>;
    return json(res, 200, { available: rows.length === 0 });
  } catch {
    return json(res, 200, { available: true });
  }
}
