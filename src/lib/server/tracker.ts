import type { Dashboard, Snapshot } from '../quota';
import { sessionAwaitingUse } from '../quota';
import { isNewAccountId } from './browser-login';
import {
  CodexError, browserAuthorization, codexRequest, exchangeBrowserCode, normalizeUsage, pingCodex, refreshTokens, tokenAvatar, tokenEmail,
  type Tokens
} from './codex';

const minute = 60_000;
const fallback = 15 * minute;
const pingRequestVersion = 3;

function hasPingQuota(snapshot: Snapshot) {
  return !snapshot.blocked && snapshot.allowed !== false &&
    (snapshot.session?.used ?? 0) < 100 && (snapshot.weekly?.used ?? 0) < 100;
}

type State = Omit<Dashboard, 'connected'> & {
  label?: string;
  testPing?: boolean;
  oauth?: Awaited<ReturnType<typeof browserAuthorization>>;
  sealed?: { iv: number[]; data: ArrayBuffer };
  target: number | null;
  lastAttempt: number | null;
  rejectedPingRequest?: string;
  scheduledPingRequest?: string;
};

const initial = (): State => ({
  snapshot: null, bank: null, enabled: false, nextPing: null, target: null,
  lastPing: null, lastAttempt: null, notice: null
});

function message(error: unknown) {
  return error instanceof CodexError ? error.message : 'Operasi Codex gagal. Periksa koneksi dan coba lagi.';
}

export class Tracker {
  private operations = Promise.resolve();

  constructor(private ctx: DurableObjectState, private env: Env) {}

  private serialize<T>(operation: () => Promise<T>) {
    const next = this.operations.then(operation);
    this.operations = next.then(() => {}, () => {});
    return next;
  }

  private async load(): Promise<State> {
    return await this.ctx.storage.get<State>('account') ?? initial();
  }

  private async save(state: State) {
    await this.ctx.storage.put('account', state);
  }

  private key() {
    const key = Uint8Array.from(atob(this.env.TOKEN_KEY), (char) => char.charCodeAt(0));
    if (key.byteLength !== 32) throw new Error('TOKEN_KEY must contain 32 bytes.');
    return crypto.subtle.importKey('raw', key, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }

  private async setTokens(state: State, tokens: Tokens) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv }, await this.key(), new TextEncoder().encode(JSON.stringify(tokens))
    );
    state.sealed = { iv: Array.from(iv), data };
    state.email = tokens.email ?? state.email;
    state.avatarUrl = tokens.avatarUrl ?? state.avatarUrl;
    await this.save(state);
  }

  private async tokens(state: State) {
    if (!state.sealed) throw new Error('No connected account.');
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(state.sealed.iv) }, await this.key(), state.sealed.data
    );
    return JSON.parse(new TextDecoder().decode(plain)) as Tokens;
  }

  private async authenticated<T>(state: State, operation: (tokens: Tokens) => Promise<T>): Promise<T> {
    let tokens = await this.tokens(state);
    const refresh = async () => {
      try {
        tokens = await refreshTokens(tokens);
        await this.setTokens(state, tokens);
      } catch (error) {
        if (error instanceof CodexError && [400, 401, 403].includes(error.status)) {
          state.enabled = false;
          throw new Error('Sesi Codex berakhir. Putuskan sambungan dan masuk kembali.');
        }
        throw error;
      }
    };
    let refreshed = false;
    if (tokens.expires_at <= Date.now() + minute) {
      await refresh();
      refreshed = true;
    }
    try {
      return await operation(tokens);
    } catch (error) {
      if (refreshed || !(error instanceof CodexError) || error.status !== 401) throw error;
      await refresh();
      return operation(tokens);
    }
  }

  private async readUsage(state: State): Promise<Snapshot> {
    return this.authenticated(state, async (tokens) => {
      state.email ??= tokens.email ?? tokenEmail(tokens.access_token);
      state.avatarUrl ??= tokens.avatarUrl ?? tokenAvatar(tokens.access_token);
      const [usage, bank] = await Promise.all([
        codexRequest('/wham/usage', tokens),
        codexRequest('/wham/rate-limit-reset-credits', tokens).catch(() => null)
      ]);
      const bankData = bank?.ok ? await bank.json<NonNullable<Parameters<typeof normalizeUsage>[1]>>().catch(() => null) : null;
      if (bankData) state.bank = normalizeUsage({}, bankData).bank;
      if (!usage.ok) {
        const mediaType = usage.headers.get('content-type') ?? '';
        const html = usage.status === 403 && mediaType.includes('text/html')
          ? await usage.text().catch(() => '') : '';
        const challenged = usage.headers.get('cf-mitigated') === 'challenge' ||
          /\/cdn-cgi\/challenge-platform\/|cf-chl-|<title>Just a moment/i.test(html.slice(0, 16_384));
        const details = mediaType.includes('application/json')
          ? await usage.json<{ error?: { code?: string } }>().catch(() => null) : null;
        const reason = details?.error?.code;
        const operation = challenged ? 'Akses kuota melalui pemeriksaan Cloudflare ChatGPT'
          : reason === 'no_matching_rule' ? 'Otorisasi endpoint kuota Codex'
          : mediaType.includes('text/html') ? 'Pembacaan kuota Codex (server mengembalikan halaman HTML)'
          : 'Pembacaan kuota Codex';
        const failure = new CodexError(usage.status, operation);
        if (bank && !bank.ok) failure.message += ` Bank reset gagal (HTTP ${bank.status}).`;
        throw failure;
      }
      const data = await usage.json<Parameters<typeof normalizeUsage>[0]>();
      const snapshot = normalizeUsage(data, bankData);
      state.bank = bankData ? snapshot.bank : state.bank ?? snapshot.bank;
      return snapshot;
    });
  }

  private async schedule(state: State, preservePending = false) {
    const snapshot = state.snapshot;
    const rejectedCurrentRequest = state.lastPing?.message === 'Auto-ping gagal (HTTP 400).' &&
      state.rejectedPingRequest === this.pingRequestId();
    const pendingTarget = (state.target ?? 0) > (state.lastAttempt ?? 0);
    const now = Date.now();
    if (state.enabled && state.sealed && !state.testPing && snapshot &&
        !rejectedCurrentRequest && state.lastPing?.message !== 'Auto-ping selesai.' &&
        (!pendingTarget || (state.target ?? 0) > now) &&
        hasPingQuota(snapshot) &&
        sessionAwaitingUse(snapshot.session, snapshot.checkedAt)) {
      state.target = Math.max(now, (state.lastAttempt ?? 0) + 1);
      state.nextPing = state.target + 1000;
      state.lastPing = { time: now, message: 'Auto-ping dijadwalkan ulang.' };
      await this.ctx.storage.setAlarm(state.nextPing);
      await this.save(state);
      return;
    }
    if (preservePending && state.enabled && state.sealed) {
      const reset = state.snapshot?.session?.resetAt ?? 0;
      const target = state.target ?? 0;
      if ((state.testPing || pendingTarget || reset <= Date.now() || reset <= (state.lastAttempt ?? 0)) &&
          await this.ctx.storage.getAlarm() !== null) {
        await this.save(state);
        return;
      }
      if (pendingTarget && !state.testPing) {
        state.nextPing = Math.max(Date.now() + 1000, state.nextPing ?? target + 5000);
        await this.ctx.storage.setAlarm(state.nextPing);
        await this.save(state);
        return;
      }
    }
    if (state.enabled && state.testPing) {
      await this.ctx.storage.setAlarm(Date.now() + 3000);
      await this.save(state);
      return;
    }
    delete state.testPing;
    if (!state.enabled || !state.sealed) {
      state.target = state.nextPing = null;
      await this.ctx.storage.deleteAlarm();
    } else {
      const reset = state.snapshot?.session?.resetAt;
      if (reset && reset > (state.lastAttempt ?? 0) && (reset > Date.now() || state.target === reset)) {
        state.target = reset;
        state.nextPing = Math.max(Date.now() + 1000, reset + 5000);
      } else {
        state.target = null;
        state.nextPing = Date.now() + fallback;
      }
      await this.ctx.storage.setAlarm(state.nextPing);
    }
    await this.save(state);
  }

  private pingRequestId() {
    return `${this.env.CODEX_PING_MODEL}:${pingRequestVersion}`;
  }

  private view(state: State): Dashboard {
    const { enabled, lastPing, nextPing, notice, snapshot } = state;
    return {
      connected: !!state.sealed, email: state.email, avatarUrl: state.avatarUrl,
      enabled, lastPing, nextPing, notice, snapshot, bank: state.bank ?? snapshot?.bank ?? null
    };
  }

  fetch(request: Request) {
    return this.serialize(async () => {
      const path = new URL(request.url).pathname;
      if (path === '/accounts' && request.method === 'GET') {
        const entries = await this.ctx.storage.list({ prefix: 'member:' });
        return Response.json([...entries.keys()].map((key) => key.slice('member:'.length)));
      }
      if (path.startsWith('/accounts/')) {
        const id = path.slice('/accounts/'.length);
        if (!isNewAccountId(id)) return new Response(null, { status: 400 });
        if (request.method === 'PUT') await this.ctx.storage.put('member:' + id, true);
        else if (request.method === 'DELETE') await this.ctx.storage.delete('member:' + id);
        else return new Response(null, { status: 405 });
        return new Response(null, { status: 204 });
      }
      const state = await this.load();
      if (path === '/ensure-alarm' && request.method === 'POST') {
        if (!state.enabled || !state.sealed) return new Response(null, { status: 204 });
        const requestId = this.pingRequestId();
        if (state.scheduledPingRequest === requestId && await this.ctx.storage.getAlarm() !== null) {
          return new Response(null, { status: 204 });
        }
        try {
          state.snapshot = await this.readUsage(state);
        } catch (error) {
          if (!state.enabled) await this.schedule(state);
          throw error;
        }
        state.scheduledPingRequest = requestId;
        await this.schedule(state, true);
        return new Response(null, { status: 200 });
      }
      if (path === '/oauth-pending' && request.method === 'GET') {
        const grant = state.oauth;
        if (!grant || grant.state !== request.headers.get('X-Quotrack-OAuth-State') || grant.expiresAt <= Date.now()) {
          return new Response(null, { status: 404 });
        }
        return Response.json({ url: grant.url, label: state.label });
      }
      if (request.method === 'GET') return Response.json({ ...this.view(state), label: state.label });
      const { action, id, label, state: callbackState, code, redirectUri, clientId } = await request.json<{
        action: string; id?: string; label?: string; state?: string; code?: string | null; redirectUri?: string; clientId?: string;
      }>();
      if (!state.sealed && action !== 'oauth-start' && action !== 'oauth-complete') {
        return new Response(null, { status: 404 });
      }
      let failure: string | null = null;
      try {
        switch (action) {
          case 'oauth-start': {
            if (state.sealed || !redirectUri) return new Response(null, { status: 409 });
            await this.key();
            const oauth = await browserAuthorization(redirectUri, clientId);
            state.oauth = oauth;
            state.label = label;
            state.notice = null;
            await this.save(state);
            return Response.json({ url: oauth.url, state: oauth.state });
          }
          case 'oauth-complete': {
            const grant = state.oauth;
            if (state.sealed || !grant || grant.state !== callbackState || grant.expiresAt <= Date.now()) {
              return new Response(null, { status: 400 });
            }
            delete state.oauth;
            await this.save(state);
            if (!code) {
              failure = 'Login Codex dibatalkan atau ditolak. Silakan coba lagi.';
              break;
            }
            await this.setTokens(state, await exchangeBrowserCode(grant, code));
            state.snapshot = await this.readUsage(state);
            break;
          }
          case 'disconnect':
            await this.ctx.storage.deleteAlarm();
            await this.ctx.storage.deleteAll();
            return Response.json(this.view(initial()));
          case 'refresh':
            if (state.sealed) state.snapshot = await this.readUsage(state);
            break;
          case 'enable':
            if (!state.sealed) break;
            state.snapshot = await this.readUsage(state);
            state.enabled = true;
            break;
          case 'test-ping':
            if (!state.enabled || !state.sealed || state.testPing) break;
            state.testPing = true;
            failure = 'Uji auto-ping dijadwalkan.';
            break;
          case 'disable':
            state.enabled = false;
            break;
          case 'redeem': {
            if (!state.sealed || !id || !/^[a-f0-9-]{36}$/i.test(id)) break;
            if (await this.ctx.storage.get('redeem:' + id)) break;
            state.snapshot = await this.readUsage(state);
            if (!(Number(state.snapshot.bank.balance) > 0)) {
              failure = 'Codex tidak melaporkan kredit reset yang tersedia.';
              break;
            }
            await this.ctx.storage.put('redeem:' + id, true);
            await this.save(state);
            const result = await this.authenticated(state, async (currentTokens) => {
              const response = await codexRequest('/wham/rate-limit-reset-credits/consume', currentTokens, {
                redeem_request_id: id
              });
              if (!response.ok) throw new CodexError(response.status, 'Penukaran kredit');
              return response.json<{ code?: string; windows_reset?: number }>();
            });
            if (result.code !== 'reset' && !(Number(result.windows_reset) > 0)) {
              failure = 'Codex tidak mengonfirmasi reset kuota.';
            } else {
              failure = 'Codex mengonfirmasi penggunaan satu kredit reset.';
              state.snapshot = null;
            }
            try {
              state.snapshot = await this.readUsage(state);
            } catch (error) {
              failure = [failure, message(error)].filter(Boolean).join(' ');
            }
            break;
          }
          default:
            return new Response(null, { status: 400 });
        }
      } catch (error) {
        failure = !state.enabled && error instanceof Error && error.message.startsWith('Sesi Codex')
          ? error.message : message(error);
      }
      state.notice = failure;
      await this.schedule(state, action === 'refresh');
      return Response.json(this.view(state));
    });
  }

  alarm() {
    return this.serialize(async () => {
      const state = await this.load();
      if (!state.enabled || !state.sealed) return;
      if (state.testPing) {
        delete state.testPing;
        await this.save(state);
        try {
          const quota = await this.readUsage(state);
          state.snapshot = quota;
          if (!quota.session || !hasPingQuota(quota)) {
            state.notice = 'Uji auto-ping dilewati karena kuota belum tersedia.';
          } else {
            await this.authenticated(state, (tokens) => pingCodex(tokens, this.env.CODEX_PING_MODEL));
            console.info('quotrack.auto_ping.test_completed');
            state.notice = 'Uji auto-ping selesai.';
            await this.save(state);
            state.snapshot = await this.readUsage(state);
          }
        } catch (error) {
          state.notice = message(error);
        }
        await this.schedule(state);
        return;
      }
      const target = state.target;
      let sending = false;
      console.info('quotrack.auto_ping.alarm', { target });
      try {
        state.snapshot = await this.readUsage(state);
        state.notice = null;
        if (target && Date.now() >= target && target > (state.lastAttempt ?? 0)) {
          const current = state.snapshot;
          const session = current.session;
          // Codex can report a later reset with zero usage before any request starts the session.
          const alreadyStarted = !!session && session.used > 0 && (session.resetAt ?? 0) > target;
          if (alreadyStarted || hasPingQuota(current)) {
            console.info('quotrack.auto_ping.decision', { target, outcome: alreadyStarted ? 'session_active' : 'sending' });
            if (!alreadyStarted) {
              sending = true;
              await this.authenticated(state, (tokens) => pingCodex(tokens, this.env.CODEX_PING_MODEL));
              sending = false;
              console.info('quotrack.auto_ping.completed', { target });
            }
            state.lastAttempt = target;
            state.lastPing = { time: Date.now(), message: alreadyStarted ? 'Sesi baru sudah aktif.' : 'Auto-ping selesai.' };
            await this.save(state);
            if (!alreadyStarted) state.snapshot = await this.readUsage(state);
          } else {
            console.info('quotrack.auto_ping.deferred', { target });
            state.lastPing = { time: Date.now(), message: 'Ditunda karena kuota belum tersedia.' };
            state.nextPing = Date.now() + minute;
            await this.ctx.storage.setAlarm(state.nextPing);
            await this.save(state);
            return;
          }
        }
      } catch (error) {
        console.warn('quotrack.auto_ping.failed', { target, status: error instanceof CodexError ? error.status : undefined });
        state.notice = error instanceof Error && error.message.startsWith('Sesi Codex') ? error.message : message(error);
        if (sending) state.lastPing = { time: Date.now(), message: state.notice };
        if (sending && error instanceof CodexError && error.status === 400) {
          state.lastAttempt = target;
          state.rejectedPingRequest = this.pingRequestId();
        } else if (state.enabled) {
          state.nextPing = Date.now() + minute;
          await this.ctx.storage.setAlarm(state.nextPing);
          await this.save(state);
          return;
        }
      }
      await this.schedule(state);
    });
  }
}
