import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { Dashboard } from '../../../lib/quota';
import { isNewAccountId, legacyAccount, oauthCookie, tracker, updateAccountIndex } from '../../../lib/server/browser-login';

export const GET: RequestHandler = async ({ platform, url, cookies, setHeaders }) => {
  setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  const env = platform?.env;
  const state = url.searchParams.get('state');
  const [expectedState, accountId = legacyAccount] = (cookies.get(oauthCookie) ?? '').split('.');
  if (!env?.TRACKER || !state || state !== expectedState ||
      (accountId !== legacyAccount && !isNewAccountId(accountId))) {
    error(400, 'Sesi login tidak cocok atau sudah kedaluwarsa. Mulai lagi dari Quotrack.');
  }
  cookies.delete(oauthCookie, { path: '/auth/callback' });
  if (accountId !== legacyAccount) await updateAccountIndex(env, accountId, 'PUT');
  const response = await tracker(env, accountId).fetch('https://tracker.internal/action', {
    method: 'POST',
    body: JSON.stringify({
      action: 'oauth-complete', state, code: url.searchParams.get('code')
    })
  });
  if (!response.ok) error(400, 'Login Codex tidak dapat diselesaikan. Mulai lagi dari Quotrack.');
  const result = await response.json<Dashboard>();
  if (!result.connected) {
    if (accountId !== legacyAccount) await updateAccountIndex(env, accountId, 'DELETE');
    error(400, result.notice ?? 'Login Codex tidak dapat diselesaikan.');
  }
  redirect(303, '/');
};
