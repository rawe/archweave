// Development entry, run by `npm run dev`: the same server as main.ts on the same port, but the UI comes
// from the Vite dev server, built from src/web on request and updated in the browser on change.
// Vite runs inside this process as middleware, so there is one address for the browser, the API and MCP.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HttpBindings } from '@hono/node-server';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import type { MiddlewareHandler } from 'hono';
import { createServer, type ViteDevServer } from 'vite';
import { start } from './start.ts';

let ready: (vite: ViteDevServer) => void;
const vite = new Promise<ViteDevServer>((resolve) => (ready = resolve));

/** Hands every request the API and MCP routes did not take to Vite, which writes the response itself. */
const web: MiddlewareHandler<{ Bindings: HttpBindings }> = async (c) => {
  const { incoming, outgoing } = c.env;
  (await vite).middlewares(incoming, outgoing, (error?: unknown) => {
    outgoing.statusCode = error ? 500 : 404;
    outgoing.end(error ? String(error) : 'Not found');
  });
  return RESPONSE_ALREADY_SENT;
};

await start({
  web: web as MiddlewareHandler,
  note: 'development: the UI is served from src/web and reloads on change',
  attach: async (server) => {
    // The hot reload socket shares the server's port instead of opening one of its own.
    const port = (server.address() as AddressInfo).port;
    const dev = await createServer({ appType: 'spa', server: { middlewareMode: true, port, hmr: { server: server as Server } } });
    ready(dev);
    return () => dev.close();
  },
});
