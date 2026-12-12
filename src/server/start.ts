import type { ServerType } from '@hono/node-server';
import type { MiddlewareHandler } from 'hono';
import { createArchWeave } from './app.ts';
import { configFromEnv } from './config.ts';

export interface StartOptions {
  /** Serves the UI; the built UI when absent (see createArchWeave). */
  web?: MiddlewareHandler;
  /** Runs once the server listens, before the addresses are printed. The returned function runs first on shutdown. */
  attach?: (server: ServerType) => Promise<() => Promise<void>>;
  /** One line printed under the addresses, saying how this process serves the UI. */
  note?: string;
}

/** Starts ArchWeave from the environment and prints where it runs. Shared by main.ts (production) and dev.ts (development). */
export async function start(options: StartOptions = {}): Promise<void> {
  const config = configFromEnv();
  const archweave = await createArchWeave(config, {}, options.web).catch((error: Error) => fail(error.message));
  const running = await archweave.listen().catch((error: NodeJS.ErrnoException) =>
    fail(error.code === 'EADDRINUSE' ? `port ${config.port} is in use. Is ArchWeave already running? Set PORT to use another port.` : error.message),
  );
  const detach = await options.attach?.(running.server);

  console.log(`ArchWeave is modeling ${config.repoDir}`);
  console.log(`  data: ${config.dataDir}`);
  console.log(`  ui:   ${running.url}`);
  console.log(`  mcp:  ${running.url}/mcp`);
  if (options.note) console.log(`  ${options.note}`);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await detach?.();
    await running.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

function fail(message: string): never {
  console.error(`archweave: ${message}`);
  process.exit(1);
}
