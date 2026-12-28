import adapter from '@sveltejs/adapter-cloudflare';

export default {
  kit: {
    adapter: adapter({
      config: 'wrangler.build.jsonc',
      platformProxy: { configPath: 'wrangler.vite-dev.jsonc', remoteBindings: false }
    })
  }
};
