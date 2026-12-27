import { createServer } from 'node:http';

const target = new URL(process.argv[2] ?? 'http://invalid');
if (target.protocol !== 'https:' || target.href !== target.origin + '/') {
  throw new Error('Berikan origin HTTPS Quotrack sebagai argumen.');
}

const address = '127.0.0.1';
const port = 1455;
const callback = '/auth/callback';
const server = createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
  if (request.method !== 'GET' || request.headers.host !== address + ':' + port) {
    response.writeHead(400).end('Request callback tidak valid.');
    return;
  }
  const url = new URL(request.url, 'http://' + address + ':' + port);
  if (url.pathname !== callback || url.origin !== 'http://' + address + ':' + port) {
    response.writeHead(404).end();
    return;
  }
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (!state || (!code && !url.searchParams.has('error'))) {
    response.writeHead(400).end('Callback Codex tidak lengkap.');
    return;
  }
  const destination = new URL(callback, target);
  destination.searchParams.set('state', state);
  if (code) destination.searchParams.set('code', code);
  response.writeHead(303, { Location: destination.href }).end();
  server.close();
});

server.once('error', (error) => {
  console.error('Helper Quotrack gagal dijalankan:', error.code);
  process.exitCode = 1;
});
server.listen(port, address, () => {
  console.log('Helper siap. Mulai login Codex dari ' + target.origin);
});
setTimeout(() => server.close(), 20 * 60_000).unref();
