import { createHmac, timingSafeEqual } from 'node:crypto';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import type { Dashboard } from '../lib/quota';
import {
  browserClient, completeOAuth, isNewAccountId, legacyAccount, loadAccounts, manualOAuthCookie,
  oauthAttempt, oauthCookie, parseManualCallback, tracker, updateAccountIndex
} from '../lib/server/browser-login';

const cookieName = 'quotrack_session';
const lifetime = 7 * 24 * 60 * 60;

function signature(secret: string, value: string) {
  return createHmac('sha256', secret).update(value).digest('hex');
}

function same(left: string, right: string) {
  return left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

function configured(env?: Env): env is Env {
  return !!env?.TRACKER && !!env.DASHBOARD_SECRET?.trim() &&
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
  if (!configured(env)) return { configured: false, accounts: null };
  if (!valid(env.DASHBOARD_SECRET, cookies.get(cookieName))) {
    return { configured: true, accounts: null };
  }
  const oauth = browserClient(env, url.origin);
  const attempt = oauth?.manual ? oauthAttempt(cookies.get(manualOAuthCookie)) : null;
  let pendingOAuth: { url: string; label: string } | null = null;
  if (attempt) {
    const response = await tracker(env, attempt.id).fetch('https://tracker.internal/oauth-pending', {
      headers: { 'X-Quotrack-OAuth-State': attempt.state }
    });
    if (response.ok) pendingOAuth = await response.json<{ url: string; label: string }>();
  }
  return {
    configured: true,
    accounts: await loadAccounts(env),
    redeemId: crypto.randomUUID(),
    oauthReady: !!oauth,
    pendingOAuth,
    manualOAuth: !!oauth?.manual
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
  logout: async ({ cookies, request }) => {
    if ((await request.formData()).get('confirm') !== 'yes') {
      return fail(400, { error: 'Konfirmasi keluar diperlukan.' });
    }
    cookies.delete(cookieName, { path: '/' });
    cookies.delete(manualOAuthCookie, { path: '/' });
    redirect(303, '/');
  },
  connect: async ({ platform, cookies, request, url }) => {
    const env = platform?.env;
    if (!configured(env) || !valid(env.DASHBOARD_SECRET, cookies.get(cookieName))) {
      return fail(401, { error: 'Masuk kembali ke Quotrack untuk melanjutkan.' });
    }
    const client = browserClient(env, url.origin);
    if (!client) return fail(503, { error: 'Callback browser Codex belum dikonfigurasi.' });
    const label = (await request.formData()).get('label');
    if (typeof label !== 'string' || !label.trim() || label.trim().length > 80) {
      return fail(400, { error: 'Isi nama akun dengan maksimal 80 karakter.' });
    }
    const accountId = crypto.randomUUID();
    const response = await tracker(env, accountId).fetch('https://tracker.internal/action', {
      method: 'POST', body: JSON.stringify({
        action: 'oauth-start', label: label.trim(), redirectUri: client.redirectUri, clientId: client.clientId
      })
    });
    if (!response.ok) return fail(400, { error: 'Login browser Codex tidak dapat dimulai.' });
    const grant = await response.json<{ url: string; state: string }>();
    cookies.set(client.manual ? manualOAuthCookie : oauthCookie, grant.state + '.' + accountId, {
      path: client.manual ? '/' : '/auth/callback', httpOnly: true, sameSite: 'lax',
      secure: url.protocol === 'https:', maxAge: 900
    });
    redirect(303, client.manual ? '/' : grant.url);
  },
  complete: async ({ platform, cookies, request, url }) => {
    const env = platform?.env;
    if (!configured(env) || !valid(env.DASHBOARD_SECRET, cookies.get(cookieName))) {
      return fail(401, { error: 'Masuk kembali ke Quotrack untuk melanjutkan.' });
    }
    const attempt = oauthAttempt(cookies.get(manualOAuthCookie));
    if (!browserClient(env, url.origin)?.manual || !attempt) {
      return fail(400, { error: 'Mulai login Codex baru dari dashboard.' });
    }
    const value = (await request.formData()).get('callback');
    const callback = typeof value === 'string' && value.length <= 4096 ? parseManualCallback(value.trim()) : null;
    if (!callback || callback.state !== attempt.state) {
      return fail(400, { error: 'Tempel URL callback lengkap dari percobaan login ini.' });
    }
    const failure = await completeOAuth(env, attempt, callback.code);
    cookies.delete(manualOAuthCookie, { path: '/' });
    if (failure) return fail(400, { error: failure });
    redirect(303, '/');
  },
  refresh: async ({ platform, cookies }) => {
    const env = platform?.env;
    if (!configured(env) || !valid(env.DASHBOARD_SECRET, cookies.get(cookieName))) {
      return fail(401, { error: 'Buka dashboard kembali untuk melanjutkan.' });
    }
    const accounts = await loadAccounts(env);
    const results = await Promise.allSettled(accounts.map(async (account) => {
      const response = await tracker(env, account.id).fetch('https://tracker.internal/action', {
        method: 'POST', body: JSON.stringify({ action: 'refresh' })
      });
      if (!response.ok) throw new Error('Pembaruan akun gagal.');
      const dashboard = await response.json<Dashboard>();
      return { ...account, ...dashboard };
    }));
    const failed = results.filter((result) => result.status === 'rejected' || result.value.notice).length;
    console.info('quotrack.dashboard.refresh', { accounts: accounts.length, failed });
    return {
      accounts: results.map((result, index) => result.status === 'fulfilled' ? result.value : accounts[index]),
      error: failed ? `Kuota gagal diperbarui untuk ${failed} dari ${accounts.length} akun.` : null
    };
  },
  tracker: async ({ platform, cookies, request }) => {
    const env = platform?.env;
    if (!configured(env) || !valid(env.DASHBOARD_SECRET, cookies.get(cookieName))) {
      return fail(401, { error: 'Buka dashboard kembali untuk melanjutkan.' });
    }
    const form = await request.formData();
    const action = form.get('action');
    const accountId = form.get('account');
    if ((accountId !== legacyAccount && !isNewAccountId(accountId)) ||
        !['refresh', 'disconnect', 'enable', 'disable', 'redeem', 'test-ping'].some((allowed) => allowed === action)) {
      return fail(400, { error: 'Tindakan tidak tersedia.' });
    }
    if (action === 'redeem' && form.get('confirm') !== 'yes') {
      return fail(400, { error: 'Konfirmasi penggunaan kredit reset diperlukan.' });
    }
    if (action === 'disconnect' && form.get('confirm') !== 'yes') {
      return fail(400, { error: 'Konfirmasi putus sambungan diperlukan.' });
    }
    const response = await tracker(env, accountId).fetch('https://tracker.internal/action', {
      method: 'POST', body: JSON.stringify({ action, id: form.get('id') })
    });
    if (!response.ok) return fail(400, { error: 'Tindakan gagal diproses.' });
    if (action === 'disconnect' && accountId !== legacyAccount) await updateAccountIndex(env, accountId, 'DELETE');
    redirect(303, '/');
  }
} satisfies Actions;
