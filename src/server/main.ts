// Production entry: serves the built UI from dist/web. `npm start` and the Docker image run its bundle.
// It must never import Vite, so the bundle stays free of dev tools; development starts dev.ts instead.
import { start } from './start.ts';

await start();
