import { createHmac, timingSafeEqual } from 'node:crypto';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import type { Dashboard } from '../lib/quota';
import { browserClient, oauthCookie, tracker } from '../lib/server/browser-login';

const cookieName = 'quotrack_session';
const lifetime = 7 * 24 * 60 * 60;

function signature(secret: string, value: string) {
  return createHmac('sha256', secret).update(value).digest('hex');
}

function same(left: string, right: string) {
  return left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

function configured(env?: Env): env is Env {
  return !!env?.TRACKER && (env.DASHBOARD_SECRET?.length ?? 0) >= 32 &&
    /^[a-zA-Z0-9+/]{43}=$/.test(env.TOKEN_KEY ?? '');
}

function valid(secret: string, cookie?: string) {
  const [expiry, mac] = (cookie ?? '').split('.');
  return /^\d{13}$/.test(expiry) && Number(expiry) > Date.now() &&
    /^[a-f\d]{64}$/.test(mac ?? '') && same(mac, signature(secret, 'session:' + expiry));
}

export const load: PageServerLoad = async ({ platform, cookies, setHeaders, url }) => {
  setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'same-origin' });
  const env = platform?.env;
  if (!configured(env)) return { configured: false, dashboard: null, redeemId: null };
  if (!valid(env.DASHBOARD_SECRET, cookies.get(cookieName))) {
    return { configured: true, dashboard: null, redeemId: null };
  }
  const response = await tracker(env).fetch('https://tracker.internal/state');
  const oauth = browserClient(env, url.origin);
  return {
    configured: true,
    dashboard: await response.json<Dashboard>(),
    redeemId: crypto.randomUUID(),
    oauthReady: !!oauth,
    requiresHelper: url.protocol === 'https:' && !!oauth?.redirectUri.startsWith('http:'),
    loopback: url.hostname === 'localhost' || url.hostname === '127.0.0.1'
      ? 'http://' + url.hostname + ':1455' : null
  };
};

export const actions = {
  login: async ({ platform, request, cookies, url }) => {
    const env = platform?.env;
    if (!configured(env)) return fail(503, { error: 'Konfigurasi Worker belum lengkap.' });
    const form = await request.formData();
    const secret = form.get('secret');
    if (typeof secret !== 'string' ||
        !same(signature(env.DASHBOARD_SECRET, secret), signature(env.DASHBOARD_SECRET, env.DASHBOARD_SECRET))) {
      return fail(401, { error: 'Kunci akses salah.' });
    }
    const expiry = String(Date.now() + lifetime * 1000);
    cookies.set(cookieName, expiry + '.' + signature(env.DASHBOARD_SECRET, 'session:' + expiry), {
      path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: lifetime
    });
    redirect(303, '/');
  },
  logout: ({ cookies }) => {
    cookies.delete(cookieName, { path: '/' });
    redirect(303, '/');
  },
  connect: async ({ platform, cookies, url }) => {
    const env = platform?.env;
    if (!configured(env) || !valid(env.DASHBOARD_SECRET, cookies.get(cookieName))) {
      return fail(401, { error: 'Masuk kembali ke Quotrack untuk melanjutkan.' });
    }
    const client = browserClient(env, url.origin);
    if (!client) return fail(503, { error: 'Callback browser Codex belum dikonfigurasi.' });
    const response = await tracker(env).fetch('https://tracker.internal/action', {
      method: 'POST', body: JSON.stringify({ action: 'oauth-start', ...client })
    });
    if (!response.ok) return fail(400, { error: 'Login browser Codex tidak dapat dimulai.' });
    const grant = await response.json<{ url: string; state: string }>();
    cookies.set(oauthCookie, grant.state, {
      path: '/auth/callback', httpOnly: true, sameSite: 'lax',
      secure: url.protocol === 'https:', maxAge: 900
    });
    redirect(303, grant.url);
  },
  tracker: async ({ platform, cookies, request }) => {
    const env = platform?.env;
    if (!configured(env) || !valid(env.DASHBOARD_SECRET, cookies.get(cookieName))) {
      return fail(401, { error: 'Buka dashboard kembali untuk melanjutkan.' });
    }
    const form = await request.formData();
    if (!['refresh', 'disconnect', 'enable', 'disable', 'redeem', 'test-ping'].some((action) => action === form.get('action'))) {
      return fail(400, { error: 'Tindakan tidak tersedia.' });
    }
    if (form.get('action') === 'redeem' && form.get('confirm') !== 'yes') {
      return fail(400, { error: 'Konfirmasi penggunaan kredit reset diperlukan.' });
    }
    const response = await tracker(env).fetch('https://tracker.internal/action', {
      method: 'POST', body: JSON.stringify({ action: form.get('action'), id: form.get('id') })
    });
    if (!response.ok) return fail(400, { error: 'Tindakan gagal diproses.' });
    redirect(303, '/');
  }
} satisfies Actions;
