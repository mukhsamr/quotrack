export const oauthCookie = 'quotrack_oauth';
const loopback = new Set(['http://localhost:1455', 'http://127.0.0.1:1455']);

export function tracker(env: Env) {
  return env.TRACKER.get(env.TRACKER.idFromName('owner'));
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
