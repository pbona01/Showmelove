const STORAGE_KEY = 'showmelove_user_map';

export function cacheUsername(email: string, username: string): void {
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedUsername = username.trim().replace(/^@/, '').toLowerCase();
  if (!normalizedEmail || !/^[a-z0-9_]{3,20}$/.test(normalizedUsername)) return;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Record<string, unknown>;
    const next: Record<string, string> = {};
    for (const [handle, value] of Object.entries(saved)) {
      if (String(value).toLowerCase() !== normalizedEmail) next[handle] = String(value);
    }
    next[normalizedUsername] = normalizedEmail;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Browser storage is optional; Supabase metadata remains authoritative.
  }
}

export function cachedUsername(email: string): string | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Record<string, unknown>;
    const match = Object.entries(saved).find(([, value]) => String(value).toLowerCase() === email.toLowerCase());
    return match?.[0]?.replace(/^@/, '').toLowerCase();
  } catch {
    return undefined;
  }
}
