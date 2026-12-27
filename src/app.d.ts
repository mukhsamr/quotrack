/// <reference types="@cloudflare/workers-types" />

declare global {
  interface Env {
    TRACKER: DurableObjectNamespace;
    DASHBOARD_SECRET: string;
    TOKEN_KEY: string;
    CODEX_PING_MODEL: string;
    CODEX_LOOPBACK_LOGIN?: string;
    CODEX_OAUTH_ORIGIN?: string;
    CODEX_OAUTH_CLIENT_ID?: string;
  }
  namespace App {
    interface Platform { env: Env }
  }
}

export {};
