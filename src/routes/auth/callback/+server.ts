import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { oauthCookie, tracker } from '../../../lib/server/browser-login';

export const GET: RequestHandler = async ({ platform, url, cookies, setHeaders }) => {
  setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  const env = platform?.env;
  const state = url.searchParams.get('state');
  if (!env?.TRACKER || !state || state !== cookies.get(oauthCookie)) {
    error(400, 'Sesi login tidak cocok atau sudah kedaluwarsa. Mulai lagi dari Quotrack.');
  }
  cookies.delete(oauthCookie, { path: '/auth/callback' });
  const response = await tracker(env).fetch('https://tracker.internal/action', {
    method: 'POST',
    body: JSON.stringify({
      action: 'oauth-complete', state, code: url.searchParams.get('code')
    })
  });
  if (!response.ok) error(400, 'Login Codex tidak dapat diselesaikan. Mulai lagi dari Quotrack.');
  redirect(303, '/');
};
