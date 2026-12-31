export interface QuotaWindow {
  name: string;
  used: number;
  resetAt: number | null;
  seconds: number | null;
}

export function sessionAwaitingUse(window: QuotaWindow | null | undefined, checkedAt: number) {
  const duration = (window?.seconds ?? 18_000) * 1000;
  return window?.used === 0 && window.resetAt !== null &&
    Math.abs(window.resetAt - checkedAt - duration) <= 5000;
}

export interface Snapshot {
  checkedAt: number;
  plan: string | null;
  blocked: boolean;
  allowed: boolean | null;
  windows: QuotaWindow[];
  session: QuotaWindow | null;
  weekly: QuotaWindow | null;
  bank: {
    balance: number | null;
    detailsAvailable: boolean;
    credits: { status: string; expiresAt: number | null; grantedAt: number | null }[];
  };
}

export interface Dashboard {
  email?: string;
  avatarUrl?: string;
  connected: boolean;
  snapshot: Snapshot | null;
  bank: Snapshot['bank'] | null;
  enabled: boolean;
  nextPing: number | null;
  lastPing: { time: number; message: string } | null;
  notice: string | null;
}

export interface AccountDashboard extends Dashboard {
  id: string;
  label: string;
}
