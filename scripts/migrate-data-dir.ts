/**
 * TEMPORARY DATA MIGRATION. Technical debt: this file, the `migrate` script in `package.json` and
 * `tests/migrate.test.ts` are removed in a future version.
 *
 * The vocabulary and data format changed with a backwards compatibility break: ArchWeave reads only the current
 * format and does not migrate anything itself, not at startup and not in the Docker image. A data directory
 * written before the break is converted once, before the new version starts, from a checkout of ArchWeave:
 *
 *   npm run migrate -- <data dir, default .archweave> [--dry-run]
 *
 * This file is the only place that knows the former keys:
 * - Elements of kind `data` become kind `schema`; `dataIds` on relations and flow steps become `schemaIds`.
 * - Layout canvases `structure:<scope>` in `layout.json` become `map:<scope>`.
 * Each step looks for the former form and does nothing when it is gone, so a second run changes nothing.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { formatJson } from '../src/server/canonical.ts';
import { MAP_CANVAS_PREFIX } from '../src/shared/model.ts';

const MODEL_FILE = 'model.json';
const LAYOUT_FILE = 'layout.json';
const LEGACY_SCHEMA_KIND = 'data';
const LEGACY_SCHEMA_IDS = 'dataIds';
const LEGACY_MAP_CANVAS_PREFIX = 'structure:';

/** A document in its current form, and what was changed to get there (empty when it already was). */
export interface Upgraded {
  value: unknown;
  changes: string[];
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The parsed `model.json` in the current form. Anything it does not recognize is passed through as it is. */
export function upgradeModel(raw: unknown): Upgraded {
  if (!isObject(raw)) return { value: raw, changes: [] };
  let kinds = 0;
  let lists = 0;
  const elements = objects(raw.elements).map((e) => {
    if (e.kind !== LEGACY_SCHEMA_KIND) return e;
    kinds++;
    return { ...e, kind: 'schema' };
  });
  const withSchemaIds = (item: Json): Json => {
    if (!(LEGACY_SCHEMA_IDS in item)) return item;
    lists++;
    return renameKey(item, LEGACY_SCHEMA_IDS, 'schemaIds');
  };
  const relations = objects(raw.relations).map(withSchemaIds);
  const flows = objects(raw.flows).map((f) => (Array.isArray(f.steps) ? { ...f, steps: objects(f.steps).map(withSchemaIds) } : f));
  if (!kinds && !lists) return { value: raw, changes: [] };
  const changes = [
    ...(kinds ? [`${plural(kinds, 'element')} of kind ${LEGACY_SCHEMA_KIND} → schema`] : []),
    ...(lists ? [`${plural(lists, 'list')} ${LEGACY_SCHEMA_IDS} → schemaIds`] : []),
  ];
  return {
    value: { ...raw, ...('elements' in raw ? { elements } : {}), ...('relations' in raw ? { relations } : {}), ...('flows' in raw ? { flows } : {}) },
    changes,
  };
}

/** The parsed `layout.json` in the current form. */
export function upgradeLayout(raw: unknown): Upgraded {
  if (!isObject(raw)) return { value: raw, changes: [] };
  const legacy = Object.keys(raw).filter((canvas) => canvas.startsWith(LEGACY_MAP_CANVAS_PREFIX));
  if (!legacy.length) return { value: raw, changes: [] };
  const out: Json = {};
  for (const [canvas, positions] of Object.entries(raw)) if (!canvas.startsWith(LEGACY_MAP_CANVAS_PREFIX)) out[canvas] = positions;
  for (const canvas of legacy) {
    const renamed = MAP_CANVAS_PREFIX + canvas.slice(LEGACY_MAP_CANVAS_PREFIX.length);
    // A position already stored under the new key is the newer one and is kept.
    out[renamed] = { ...(isObject(raw[canvas]) ? raw[canvas] : {}), ...(isObject(out[renamed]) ? out[renamed] : {}) };
  }
  return { value: sortKeys(out), changes: [`${plural(legacy.length, 'canvas key')} ${LEGACY_MAP_CANVAS_PREFIX}… → ${MAP_CANVAS_PREFIX}…`] };
}

export interface MigrationOptions {
  /** Report what would change and write nothing. */
  dryRun?: boolean;
}

export interface MigrationReport {
  /** What was changed, or with `dryRun` what would be, one line each. */
  changes: string[];
  /** What could not be migrated and was left as it is, for a person to look at. */
  problems: string[];
}

export async function migrateDataDir(dataDir: string, options: MigrationOptions = {}): Promise<MigrationReport> {
  const report: MigrationReport = { changes: [], problems: [] };
  if (!fs.existsSync(dataDir)) return report;
  await migrateFile(dataDir, MODEL_FILE, upgradeModel, !!options.dryRun, report);
  await migrateFile(dataDir, LAYOUT_FILE, upgradeLayout, !!options.dryRun, report);
  return report;
}

async function migrateFile(dataDir: string, name: string, upgrade: (raw: unknown) => Upgraded, dryRun: boolean, report: MigrationReport): Promise<void> {
  const file = path.join(dataDir, name);
  if (!fs.existsSync(file)) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    report.problems.push(`${name} is not valid JSON and was left as it is`);
    return;
  }
  const { value, changes } = upgrade(parsed);
  if (!changes.length) return;
  // Keys keep their place, so a file written in canonical order stays in it and the Git diff shows only the rename.
  if (!dryRun) await fsp.writeFile(file, formatJson(value));
  report.changes.push(...changes.map((c) => `${name}: ${c}`));
}

/** The report as lines for a log, or an empty list when there was nothing to do. */
export function describeMigration(report: MigrationReport, dryRun = false): string[] {
  return [
    ...report.changes.map((c) => `${dryRun ? 'would migrate' : 'migrated'}: ${c}`),
    ...report.problems.map((p) => `migration skipped: ${p}`),
  ];
}

/** `item` with `from` renamed to `to` in the same position; a list already under `to` is kept and joined. */
function renameKey(item: Json, from: string, to: string): Json {
  const out: Json = {};
  for (const [key, value] of Object.entries(item)) {
    if (key === to) continue;
    if (key !== from) out[key] = value;
    else out[to] = Array.isArray(value) && Array.isArray(item[to]) ? [...new Set([...(item[to] as unknown[]), ...value])] : value;
  }
  return out;
}

function sortKeys(object: Json): Json {
  return Object.fromEntries(Object.keys(object).sort().map((key) => [key, object[key]]));
}


// Run as a command (not when the test imports this file).
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const dataDir = path.resolve(args.find((a) => !a.startsWith('--')) ?? '.archweave');
  const report = await migrateDataDir(dataDir, { dryRun });
  const lines = describeMigration(report, dryRun);
  console.log(lines.length ? lines.join('\n') : `${dataDir} is up to date.`);
  if (dryRun && report.changes.length) console.log('Dry run: nothing was written. Run again without --dry-run to apply.');
  process.exitCode = report.problems.length ? 1 : 0;
}
