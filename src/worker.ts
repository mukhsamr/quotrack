// The Cloudflare adapter writes this entrypoint during the build.
// @ts-ignore Generated module.
import web from '../.svelte-kit/cloudflare-tmp/svelte-worker.js';
import { accountIds, tracker } from './lib/server/browser-login';

export default {
  fetch: web.fetch,
  async scheduled(_event: ScheduledController, env: Env) {
    const results = await Promise.allSettled((await accountIds(env)).map(async (id) => {
      const result = await tracker(env, id).fetch('https://tracker.internal/ensure-alarm', { method: 'POST' });
      if (!result.ok) throw new Error('Pemulihan alarm gagal.');
      return result.status === 200;
    }));
    const recovered = results.filter((result) => result.status === 'fulfilled' && result.value).length;
    const failed = results.filter((result) => result.status === 'rejected').length;
    if (recovered || failed) console.info('quotrack.auto_ping.alarm_recovery', { recovered, failed });
  }
};
export { Tracker } from './lib/server/tracker';
