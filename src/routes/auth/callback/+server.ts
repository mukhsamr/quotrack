import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { completeOAuth, oauthAttempt, oauthCookie } from '../../../lib/server/browser-login';

export const GET: RequestHandler = async ({ platform, url, cookies, setHeaders }) => {
  setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  const env = platform?.env;
  const state = url.searchParams.get('state');
  const attempt = oauthAttempt(cookies.get(oauthCookie));
  if (!env?.TRACKER || !attempt || state !== attempt.state) {
    error(400, 'Sesi login tidak cocok atau sudah kedaluwarsa. Mulai lagi dari Quotrack.');
  }
  cookies.delete(oauthCookie, { path: '/auth/callback' });
  const failure = await completeOAuth(env, attempt, url.searchParams.get('code'));
  if (failure) error(400, failure);
  redirect(303, '/');
};
