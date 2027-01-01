import type { AccountDashboard, Dashboard } from '../quota';

export const oauthCookie = 'quotrack_oauth';
export const manualOAuthCookie = 'quotrack_oauth_manual';
export const legacyAccount = 'owner';
export const manualRedirectUri = 'http://127.0.0.1:1455/auth/callback';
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

export async function accountIds(env: Env): Promise<string[]> {
  const response = await tracker(env, 'accounts').fetch('https://tracker.internal/accounts');
  if (!response.ok) throw new Error('Daftar akun Codex gagal dibaca.');
  return [legacyAccount, ...await response.json<string[]>()];
}

export async function loadAccounts(env: Env): Promise<AccountDashboard[]> {
  const ids = await accountIds(env);
  const states = await Promise.all(ids.map(async (id) => {
    const response = await tracker(env, id).fetch('https://tracker.internal/state');
    if (!response.ok) throw new Error('Status akun Codex gagal dibaca.');
    const account = await response.json<Dashboard & { label?: string }>();
    return { ...account, id, label: account.label || 'Akun Codex utama' };
  }));
  return states.filter((account) => account.connected);
}

export function oauthAttempt(cookie?: string) {
  const [state, id = legacyAccount, extra] = (cookie ?? '').split('.');
  if (!isNewAccountId(state) || (id !== legacyAccount && !isNewAccountId(id)) || extra !== undefined) return null;
  return { state, id };
}

export function parseManualCallback(input: string) {
  const url = URL.parse(input);
  if (!url || url.origin + url.pathname !== manualRedirectUri || url.username || url.password || url.hash) return null;
  const [state] = url.searchParams.getAll('state');
  const [code] = url.searchParams.getAll('code');
  const issuer = url.searchParams.get('iss');
  if (!state || !code || url.searchParams.getAll('state').length !== 1 || url.searchParams.getAll('code').length !== 1 ||
      (issuer && issuer !== 'https://auth.openai.com')) return null;
  return { state, code };
}

export async function completeOAuth(env: Env, attempt: { id: string; state: string }, code: string | null) {
  if (attempt.id !== legacyAccount) await updateAccountIndex(env, attempt.id, 'PUT');
  const response = await tracker(env, attempt.id).fetch('https://tracker.internal/action', {
    method: 'POST',
    body: JSON.stringify({ action: 'oauth-complete', state: attempt.state, code })
  });
  if (!response.ok) return 'Login Codex tidak dapat diselesaikan. Mulai lagi dari Quotrack.';
  const result = await response.json<Dashboard>();
  if (result.connected) return null;
  if (attempt.id !== legacyAccount) await updateAccountIndex(env, attempt.id, 'DELETE');
  return result.notice ?? 'Login Codex tidak dapat diselesaikan.';
}

export function browserClient(env: Env, origin: string) {
  if (loopback.has(origin)) return { redirectUri: origin + '/auth/callback' };
  if (origin.startsWith('https://') && env.CODEX_OAUTH_ORIGIN === origin && env.CODEX_OAUTH_CLIENT_ID) {
    return { redirectUri: origin + '/auth/callback', clientId: env.CODEX_OAUTH_CLIENT_ID };
  }
  if (origin.startsWith('https://')) {
    return { redirectUri: manualRedirectUri, manual: true };
  }
  return null;
}
