export { Tracker } from './lib/server/tracker';

export default {
  fetch() {
    return new Response(null, { status: 404 });
  }
};
