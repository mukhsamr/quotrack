import { expect, spyOn, test } from 'bun:test';
import { Tracker } from '../src/lib/server/tracker';
import { CodexError, pingCodex } from '../src/lib/server/codex';

function resetAlarm(session, quota = {}, stored = {}) {
  const target = Date.now() - 1000;
  const nextPing = target + 5000;
  const nextReset = target + 5 * 60 * 60_000;
  let state = { enabled: true, sealed: {}, target, nextPing, lastAttempt: null, ...stored };
  let alarm = state.nextPing;
  const writes = [];
  const tracker = new Tracker({
    storage: {
      get: async () => structuredClone(state),
      put: async (_, value) => { state = structuredClone(value); },
      getAlarm: async () => alarm,
      setAlarm: async (time) => { alarm = time; writes.push(time); }
    }
  }, {});
  tracker.readUsage = async () => ({ ...quota, session: session && { resetAt: nextReset, ...session } });
  const sends = [];
  tracker.authenticated = async () => { sends.push('ping'); };
  return { tracker, target, nextPing, nextReset, writes, sends, state: () => state };
}

test('an unsupported model falls back to a visible model from the account catalog', async () => {
  const fetchMock = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({
      detail: "The 'gpt-5.6-terra' model is not supported when using Codex with a ChatGPT account."
    }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ models: [
      { slug: 'gpt-hidden', visibility: 'hide', priority: 0 },
      { slug: 'gpt-5.6-terra', priority: 1 },
      { slug: 'gpt-available', priority: 2 }
    ] }))
    .mockResolvedValueOnce(new Response('event: response.completed\n\n'));
  try {
    await pingCodex({ access_token: 'test' }, 'gpt-5.6-terra');
    expect(fetchMock.mock.calls).toHaveLength(3);
    expect(fetchMock.mock.calls[1][0]).toContain('/codex/models?client_version=');
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).model).toBe('gpt-available');
  } finally {
    fetchMock.mockRestore();
  }
});

test('the default Astra ping uses the same request as a successful fallback', async () => {
  const fetchMock = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response('event: response.completed\n\n'));
  try {
    await pingCodex({ access_token: 'test' }, 'gpt-6.3-astra');
    expect(fetchMock.mock.calls).toHaveLength(1);
    const request = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(request.model).toBe('gpt-6.3-astra');
    expect(request.reasoning).toBeUndefined();
  } finally {
    fetchMock.mockRestore();
  }
});

test('refresh schedules a ping immediately for an unused session with a rolling reset', async () => {
  const checkedAt = Date.now();
  const resetAt = checkedAt + 5 * 60 * 60_000;
  const { tracker, state, sends } = resetAlarm({ used: 0, resetAt }, { checkedAt }, {
    target: resetAt,
    nextPing: resetAt + 5000
  });
  await tracker.fetch(new Request('https://tracker.internal/action', {
    method: 'POST', body: JSON.stringify({ action: 'refresh' })
  }));
  expect(state().nextPing).toBeLessThan(Date.now() + 5000);
  await tracker.alarm();
  expect(sends).toHaveLength(1);
});

test('alarm recovery rearms an idle account once for a new ping configuration', async () => {
  const checkedAt = Date.now();
  const resetAt = checkedAt + 5 * 60 * 60_000;
  const { tracker, state, writes } = resetAlarm({ used: 0, resetAt }, { checkedAt }, {
    target: resetAt,
    nextPing: resetAt + 5000,
    scheduledPingRequest: 'old-model:3'
  });
  const ensureAlarm = () => tracker.fetch(new Request('https://tracker.internal/ensure-alarm', { method: 'POST' }));
  expect((await ensureAlarm()).status).toBe(200);
  expect(state().nextPing).toBeLessThan(Date.now() + 5000);
  expect((await ensureAlarm()).status).toBe(204);
  expect(writes).toHaveLength(1);
});

test('refresh keeps a pending alarm and an unused new window still gets pinged', async () => {
  const { tracker, target, nextPing, nextReset, writes, sends, state } = resetAlarm({ used: 0 });
  const response = await tracker.fetch(new Request('https://tracker.internal/action', {
    method: 'POST', body: JSON.stringify({ action: 'refresh' })
  }));

  expect(response.ok).toBe(true);
  expect(state().snapshot.session.resetAt).toBe(nextReset);
  expect(state().target).toBe(target);
  expect(state().nextPing).toBe(nextPing);
  expect(writes).toEqual([]);

  await tracker.alarm();
  await tracker.alarm();
  expect(sends).toHaveLength(1);
  expect(state().lastPing.message).toBe('Auto-ping selesai.');
  expect(state().lastAttempt).toBe(target);
  expect(state().target).toBe(nextReset);
});

test('a newer window with usage is already active', async () => {
  const { tracker, target, nextReset, writes, sends, state } = resetAlarm({ used: 2 });
  await tracker.alarm();
  expect(sends).toHaveLength(0);
  expect(state().lastAttempt).toBe(target);
  expect(writes).toEqual([nextReset + 5000]);
});

test('a blocked unused window keeps the reset pending for retry', async () => {
  const { tracker, target, sends, state } = resetAlarm({ used: 0 }, { blocked: true });
  const started = Date.now();
  await tracker.alarm();
  expect(sends).toHaveLength(0);
  expect(state().lastAttempt).toBeNull();
  expect(state().target).toBe(target);
  expect(state().nextPing).toBeGreaterThanOrEqual(started + 60_000);
  expect(state().nextPing).toBeLessThanOrEqual(Date.now() + 60_000);
});

test('a transient ping failure keeps the same reset pending until a retry succeeds', async () => {
  const { tracker, target, state } = resetAlarm({ used: 0 });
  tracker.authenticated = async () => { throw new CodexError(503, 'Auto-ping'); };
  const started = Date.now();
  await tracker.alarm();

  expect(state().target).toBe(target);
  expect(state().lastAttempt).toBeNull();
  expect(state().nextPing).toBeGreaterThanOrEqual(started + 60_000);
  expect(state().nextPing).toBeLessThanOrEqual(Date.now() + 60_000);

  tracker.authenticated = async () => {};
  await tracker.alarm();
  expect(state().lastAttempt).toBe(target);
  expect(state().lastPing.message).toBe('Auto-ping selesai.');
});

test('refresh advances a stale alarm after the previous reset was skipped', async () => {
  const checkedAt = Date.now();
  const resetAt = checkedAt + 5 * 60 * 60_000;
  const { tracker, writes, state } = resetAlarm({ used: 0, resetAt }, { checkedAt }, {
    target: resetAt,
    nextPing: resetAt + 5000,
    lastAttempt: checkedAt - 60_000,
    lastPing: { time: checkedAt - 59_000, message: 'Sesi baru sudah aktif.' }
  });
  const refresh = () => tracker.fetch(new Request('https://tracker.internal/action', {
    method: 'POST', body: JSON.stringify({ action: 'refresh' })
  }));
  await refresh();
  const nextPing = state().nextPing;
  expect(nextPing).toBeLessThan(checkedAt + 5000);
  await refresh();
  expect(writes).toEqual([nextPing]);
});
