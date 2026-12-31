import type { QuotaWindow, Snapshot } from '../quota';

const issuer = 'https://auth.openai.com';
const backend = 'https://chatgpt.com/backend-api';
const clientId = 'app_EMoamEEZ73f0CkXaXp7hrann';
const codexCliVersion = '0.177.1';

export interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  client_id?: string;
  account_id?: string;
  email?: string;
  avatarUrl?: string;
}

export class CodexError extends Error {
  constructor(public status: number, operation: string) {
    super(`${operation} gagal (HTTP ${status}).`);
  }
}

export function request(url: string, init: RequestInit = {}) {
  return fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(25_000) });
}

export async function browserAuthorization(redirectUri: string, oauthClientId = clientId) {
  const state = crypto.randomUUID();
  const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const url = new URL(issuer + '/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: oauthClientId, redirect_uri: redirectUri, response_type: 'code',
    scope: 'openid profile email offline_access api.connectors.read api.connectors.invoke',
    code_challenge: Buffer.from(hash).toString('base64url'), code_challenge_method: 'S256',
    state, id_token_add_organizations: 'true', codex_cli_simplified_flow: 'true',
    originator: 'codex_cli_rs'
  }).toString();
  return { url: url.href, state, verifier, redirectUri, clientId: oauthClientId, expiresAt: Date.now() + 900_000 };
}

export function exchangeBrowserCode(grant: Awaited<ReturnType<typeof browserAuthorization>>, code: string) {
  return tokenRequest({
    grant_type: 'authorization_code', code, code_verifier: grant.verifier, redirect_uri: grant.redirectUri
  }, grant.clientId);
}

async function tokenRequest(fields: Record<string, string>, oauthClientId: string, previous?: Tokens): Promise<Tokens> {
  const response = await request(issuer + '/oauth/token', {
    method: 'POST', body: new URLSearchParams({ client_id: oauthClientId, ...fields })
  });
  if (!response.ok) throw new CodexError(response.status, 'Penerbitan token');
  const data = await response.json<{ access_token: string; refresh_token?: string; id_token?: string; expires_in?: number }>();
  const refresh = data.refresh_token ?? previous?.refresh_token;
  if (!data.access_token || !refresh) throw new Error('Respons token tidak lengkap.');
  return {
    access_token: data.access_token, refresh_token: refresh, client_id: oauthClientId,
    account_id: accountId(data.id_token) ?? accountId(data.access_token) ?? previous?.account_id,
    email: tokenEmail(data.id_token) ?? tokenEmail(data.access_token) ?? previous?.email,
    avatarUrl: tokenAvatar(data.id_token) ?? tokenAvatar(data.access_token) ?? previous?.avatarUrl,
    expires_at: Date.now() + 1000 * (Number(data.expires_in) || 1800)
  };
}

export function refreshTokens(tokens: Tokens) {
  return tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }, tokens.client_id ?? clientId, tokens);
}

function tokenClaims(token?: string) {
  try {
    const encoded = token?.split('.')[1];
    if (!encoded) return undefined;
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
}

function accountId(token?: string): string | undefined {
  const id = tokenClaims(token)?.['https://api.openai.com/auth']?.chatgpt_account_id;
  return typeof id === 'string' ? id : undefined;
}

export function tokenEmail(token?: string): string | undefined {
  const claims = tokenClaims(token);
  const email = claims?.email ?? claims?.['https://api.openai.com/profile']?.email;
  return typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email) ? email : undefined;
}

export function tokenAvatar(token?: string): string | undefined {
  const claims = tokenClaims(token);
  const picture = claims?.picture ?? claims?.['https://api.openai.com/profile']?.picture;
  if (typeof picture !== 'string' || picture.length > 2048) return;
  const url = URL.parse(picture);
  if (url?.protocol === 'https:' && !url.username && !url.password) return url.href;
}

export function codexRequest(path: string, tokens: Tokens, body?: object, stream = false) {
  const headers = new Headers({
    Authorization: `Bearer ${tokens.access_token}`,
    Accept: stream ? 'text/event-stream' : 'application/json'
  });
  if (path !== '/wham/usage') headers.set('OpenAI-Beta', 'codex-1');
  if (path.startsWith('/codex/')) {
    headers.set('originator', 'codex_cli_rs');
    headers.set('version', codexCliVersion);
    headers.set('User-Agent', `codex_cli_rs/${codexCliVersion}`);
  }
  const id = tokens.account_id ?? accountId(tokens.access_token);
  if (id) headers.set('ChatGPT-Account-ID', id);
  if (body) headers.set('Content-Type', 'application/json');
  return request(backend + path, {
    headers, method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined
  });
}

function time(value?: number | string) {
  if (!value) return null;
  const numeric = Number(value);
  const timestamp = Number.isFinite(numeric)
    ? numeric * (numeric < 1e12 ? 1000 : 1)
    : Date.parse(String(value));
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
}

interface WindowData { used_percent?: number; reset_at?: number; limit_window_seconds?: number }
interface RateLimit {
  primary_window?: WindowData;
  secondary_window?: WindowData;
  limit_reached?: boolean;
  allowed?: boolean;
}
interface Usage {
  plan_type?: string;
  rate_limit?: RateLimit;
  code_review_rate_limit?: RateLimit;
  additional_rate_limits?: { limit_name?: string; metered_feature?: string; rate_limit: RateLimit }[];
  rate_limit_reset_credits?: { available_count?: number };
}
interface Bank {
  available_count?: number;
  credits?: { status?: string; expires_at?: string | number; granted_at?: string | number }[];
}

function windowData(name: string, value?: WindowData): QuotaWindow | null {
  if (!value || !Number.isFinite(value.used_percent)) return null;
  return {
    name, used: Math.min(100, Math.max(0, value.used_percent!)),
    resetAt: time(value.reset_at), seconds: value.limit_window_seconds ?? null
  };
}

export function normalizeUsage(usage: Usage, bank: Bank | null): Snapshot {
  const primary = windowData('Sesi 5 jam', usage.rate_limit?.primary_window);
  const secondary = windowData('Mingguan', usage.rate_limit?.secondary_window);
  const main = [primary, secondary].filter((window): window is QuotaWindow => window !== null);
  const session = main.find((window) => window.seconds === 18_000) ?? (primary?.seconds === null ? primary : null);
  const weekly = main.find((window) => window.seconds === 604_800) ?? (secondary?.seconds === null ? secondary : null);
  if (session) session.name = 'Sesi 5 jam';
  if (weekly) weekly.name = 'Mingguan';
  for (const window of main) {
    if (window !== session && window !== weekly) window.name = 'Kuota Codex';
  }

  const extras = [
    { limit_name: 'Review kode', rate_limit: usage.code_review_rate_limit },
    ...(usage.additional_rate_limits ?? [])
  ];
  const windows = [...main];
  for (const extra of extras) {
    const label = extra.limit_name || ('metered_feature' in extra && extra.metered_feature) || 'Kuota tambahan';
    const first = windowData(label, extra.rate_limit?.primary_window);
    const second = windowData(label + ' · sekunder', extra.rate_limit?.secondary_window);
    if (first) windows.push(first);
    if (second) windows.push(second);
  }
  return {
    checkedAt: Date.now(), plan: usage.plan_type ?? null,
    blocked: usage.rate_limit?.limit_reached === true, allowed: usage.rate_limit?.allowed ?? null,
    windows, session, weekly,
    bank: {
      balance: bank?.available_count ?? usage.rate_limit_reset_credits?.available_count ?? null,
      detailsAvailable: bank !== null,
      credits: (bank?.credits ?? []).map((credit) => ({
        status: credit.status ?? 'unknown', expiresAt: time(credit.expires_at), grantedAt: time(credit.granted_at)
      }))
    }
  };
}

export async function pingCodex(tokens: Tokens, model: string) {
  if (await sendCodexPing(tokens, model, true)) return;

  const catalog = await codexRequest(`/codex/models?client_version=${codexCliVersion}`, tokens);
  if (!catalog.ok) throw new CodexError(catalog.status, 'Daftar model Codex');
  const data = await catalog.json<{
    models?: { slug?: string; visibility?: string; disabled?: boolean; priority?: number }[];
  }>();
  const fallbackModel = data.models?.filter((entry) =>
    entry.slug?.startsWith('gpt-') && entry.slug !== model && !entry.slug.endsWith('-review') &&
    entry.visibility !== 'hide' && !entry.disabled
  ).sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity))[0]?.slug;
  if (!fallbackModel || !(await sendCodexPing(tokens, fallbackModel))) {
    throw new CodexError(400, 'Auto-ping');
  }
}

async function sendCodexPing(tokens: Tokens, model: string, minimalReasoning = false) {
  const response = await codexRequest('/codex/responses', tokens, {
    model, instructions: 'Reply with OK.', input: [
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }
    ],
    ...(minimalReasoning ? { reasoning: { effort: 'none', summary: 'auto' } } : {}),
    store: false, stream: true
  }, true);
  if (!response.ok) {
    if (response.status === 400) {
      const data = await response.json<{
        detail?: unknown;
        error?: { message?: unknown; code?: unknown; param?: unknown };
      }>().catch(() => null);
      const diagnostic = data?.error?.message ?? data?.detail;
      console.warn('quotrack.auto_ping.rejected', {
        model,
        detail: typeof diagnostic === 'string' ? diagnostic.slice(0, 300) : undefined,
        code: typeof data?.error?.code === 'string' ? data.error.code.slice(0, 80) : undefined,
        param: typeof data?.error?.param === 'string' ? data.error.param.slice(0, 80) : undefined
      });
      if (typeof diagnostic === 'string' && /model.*not supported/i.test(diagnostic)) return false;
    }
    throw new CodexError(response.status, 'Auto-ping');
  }
  const body = await response.text();
  if (!/^event:\s*response\.completed\s*$/m.test(body) &&
      !/^data:.*"type"\s*:\s*"response\.completed"/m.test(body)) {
    throw new Error('Codex tidak mengonfirmasi penyelesaian auto-ping.');
  }
  console.info('quotrack.auto_ping.model_completed', { model });
  return true;
}
