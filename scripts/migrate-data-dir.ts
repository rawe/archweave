/**
 * TEMPORARY: runs the data migration of `src/server/migrate.ts` by hand and is removed with it.
 * The server does the same at every start; run this to see the changes first or to migrate a directory
 * without starting the server.
 *
 *   npm run migrate -- [data dir, default .archweave] [--dry-run]
 */
import path from 'node:path';
import { describeMigration, migrateDataDir } from '../src/server/migrate.ts';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const dataDir = path.resolve(args.find((a) => !a.startsWith('--')) ?? '.archweave');

const report = await migrateDataDir(dataDir, { dryRun });
const lines = describeMigration(report, dryRun);
console.log(lines.length ? lines.join('\n') : `${dataDir} is up to date.`);
if (dryRun && report.changes.length) console.log('Dry run: nothing was written. Run again without --dry-run to apply.');
process.exitCode = report.problems.length ? 1 : 0;
