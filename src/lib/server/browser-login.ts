import type { AccountDashboard, Dashboard } from '../quota';

export const oauthCookie = 'quotrack_oauth';
export const legacyAccount = 'owner';
const loopback = new Set(['http://localhost:1455', 'http://127.0.0.1:1455']);

export function isNewAccountId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
}

export function tracker(env: Env, id: string) {
  return env.TRACKER.get(env.TRACKER.idFromName(id));
}

export async function updateAccountIndex(env: Env, id: string, method: 'PUT' | 'DELETE') {
  const response = await tracker(env, 'accounts').fetch('https://tracker.internal/accounts/' + id, { method });
  if (!response.ok) throw new Error('Daftar akun Codex gagal diperbarui.');
}

export async function loadAccounts(env: Env): Promise<AccountDashboard[]> {
  const response = await tracker(env, 'accounts').fetch('https://tracker.internal/accounts');
  if (!response.ok) throw new Error('Daftar akun Codex gagal dibaca.');
  const ids = [legacyAccount, ...await response.json<string[]>()];
  const states = await Promise.all(ids.map(async (id) => {
    const response = await tracker(env, id).fetch('https://tracker.internal/state');
    if (!response.ok) throw new Error('Status akun Codex gagal dibaca.');
    const account = await response.json<Dashboard & { label?: string }>();
    return { ...account, id, label: account.label || 'Akun Codex utama' };
  }));
  return states.filter((account) => account.connected);
}

export function browserClient(env: Env, origin: string) {
  if (loopback.has(origin)) return { redirectUri: origin + '/auth/callback' };
  if (origin.startsWith('https://') && env.CODEX_OAUTH_ORIGIN === origin && env.CODEX_OAUTH_CLIENT_ID) {
    return { redirectUri: origin + '/auth/callback', clientId: env.CODEX_OAUTH_CLIENT_ID };
  }
  if (origin.startsWith('https://') && env.CODEX_LOOPBACK_LOGIN === 'true') {
    return { redirectUri: 'http://127.0.0.1:1455/auth/callback' };
  }
  return null;
}
