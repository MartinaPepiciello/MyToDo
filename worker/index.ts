export { Hub } from './hub.ts';
export interface Env { HUB: DurableObjectNamespace; ASSETS: Fetcher; /** Needed once, to create the first account. */ SETUP_KEY?: string }

// The app's files are served straight from Cloudflare's edge; everything with data goes to the one Hub.
export default {
  fetch(req: Request, env: Env) {
    const p = new URL(req.url).pathname;
    if (/^\/(api|mcp|oauth|cal|\.well-known)(\/|$)/.test(p)) return env.HUB.get(env.HUB.idFromName('home')).fetch(req);
    return env.ASSETS.fetch(req);
  },
};
