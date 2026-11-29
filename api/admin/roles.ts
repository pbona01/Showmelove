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
    const actor = (await userResponse.json()) as { id: string; email?: string };

    const adminHeaders = {
      apikey: secret,
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    };

    const [actorRoleRes, settingsRes] = await Promise.all([
      fetch(`${base}/rest/v1/user_roles?user_id=eq.${encodeURIComponent(actor.id)}&select=role`, {
        headers: adminHeaders,
      }),
      fetch(`${base}/rest/v1/master_wallet_settings?singleton=eq.true&select=authorized_super_admin_id`, {
        headers: adminHeaders,
      }),
    ]);
    const actorRoles = (await actorRoleRes.json()) as Array<{ role: string }>;
    const settings = (await settingsRes.json()) as Array<{ authorized_super_admin_id: string | null }>;
    const isSuperAdmin =
      actorRoles[0]?.role === 'super_admin' ||
      settings[0]?.authorized_super_admin_id === actor.id ||
      String(actor.email || '').toLowerCase() === 'davvypedro@gmail.com';

    if (!isSuperAdmin) {
      return json(res, 403, { error: 'Only Master Admin (davvypedro@gmail.com) can grant or revoke admin roles.' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const targetEmail = String(body.email || '').trim().toLowerCase();
    const targetRole = String(body.role || '').trim();

    if (!targetEmail || !targetEmail.includes('@')) {
      return json(res, 400, { error: 'Enter a valid account email address.' });
    }
    if (!['admin', 'user'].includes(targetRole)) {
      return json(res, 400, { error: 'Role must be admin or user.' });
    }

    const usersRes = await fetch(`${base}/auth/v1/admin/users?page=1&per_page=1000`, {
      headers: adminHeaders,
    });
    if (!usersRes.ok) throw new Error('Unable to look up users.');
    const usersPayload = (await usersRes.json()) as { users?: Array<any> };
    const targetUser = (usersPayload.users || []).find(
      (u) => String(u.email || '').toLowerCase() === targetEmail,
    );

    if (!targetUser) {
      return json(res, 404, { error: `No registered account found for ${targetEmail}. They must sign up first.` });
    }

    if (targetUser.id === actor.id && targetRole === 'user') {
      return json(res, 400, { error: 'You cannot revoke your own Super Admin role.' });
    }

    // Check existing role so super_admin is not accidentally downgraded
    const existingRes = await fetch(
      `${base}/rest/v1/user_roles?user_id=eq.${encodeURIComponent(targetUser.id)}&select=role`,
      { headers: adminHeaders },
    );
    const existingRoles = (await existingRes.json()) as Array<{ role: string }>;
    if (existingRoles[0]?.role === 'super_admin' && targetRole !== 'admin') {
      return json(res, 400, { error: 'Super Admin accounts cannot be downgraded here.' });
    }

    const upsertRes = await fetch(`${base}/rest/v1/user_roles?on_conflict=user_id`, {
      method: 'POST',
      headers: {
        ...adminHeaders,
        Prefer: 'resolution=merge-duplicates,return=representation',
      },
      body: JSON.stringify({
        user_id: targetUser.id,
        role: targetRole,
        updated_at: new Date().toISOString(),
      }),
    });

    if (!upsertRes.ok) {
      const errText = await upsertRes.text();
      throw new Error(`Failed to update role: ${errText}`);
    }

    await fetch(`${base}/rest/v1/admin_audit_logs`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        actor_id: actor.id,
        action: targetRole === 'admin' ? 'GRANT_ADMIN_ROLE' : 'REVOKE_ADMIN_ROLE',
        target_type: 'user_role',
        target_id: targetEmail,
        metadata: { targetUserId: targetUser.id, role: targetRole },
      }),
    }).catch(() => {});

    return json(res, 200, { ok: true, email: targetEmail, role: targetRole });
  } catch (error) {
    return json(res, 500, { error: error instanceof Error ? error.message : 'Unable to update admin role.' });
  }
}
