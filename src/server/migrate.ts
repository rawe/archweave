/**
 * Brings a data directory written by an older ArchWeave up to date. Runs at every start before the data is
 * read, and as `npm run migrate -- <data dir> [--dry-run]` to see or apply it by hand. Each step looks for
 * the old form and does nothing when it is gone, so running it again changes nothing.
 *
 * - `docs/` becomes `documents/`, the folder of the Documents view.
 * - The Architecture Map's layout canvases `structure:<scope>` in `layout.json` become `map:<scope>`.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Layout, MAP_CANVAS_PREFIX } from '../shared/model.ts';
import { canonicalLayout, formatJson } from './canonical.ts';

const LEGACY_DOCUMENTS_DIR = 'docs';
const DOCUMENTS_DIR = 'documents';
const LAYOUT_FILE = 'layout.json';
const LEGACY_MAP_CANVAS_PREFIX = 'structure:';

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
  await moveDocuments(dataDir, !!options.dryRun, report);
  await renameMapCanvases(dataDir, !!options.dryRun, report);
  return report;
}

async function moveDocuments(dataDir: string, dryRun: boolean, report: MigrationReport): Promise<void> {
  const from = path.join(dataDir, LEGACY_DOCUMENTS_DIR);
  const to = path.join(dataDir, DOCUMENTS_DIR);
  if (!isDirectory(from)) return;
  if (!fs.existsSync(to)) {
    if (!dryRun) await fsp.rename(from, to);
    report.changes.push(`${LEGACY_DOCUMENTS_DIR}/ → ${DOCUMENTS_DIR}/`);
    return;
  }
  // Both exist, for example after a pull of files written by an older version: move what does not clash.
  for (const file of await filesIn(from)) {
    const target = path.join(to, file);
    if (fs.existsSync(target)) {
      report.problems.push(`${LEGACY_DOCUMENTS_DIR}/${file} left in place: ${DOCUMENTS_DIR}/${file} exists`);
      continue;
    }
    if (!dryRun) {
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.rename(path.join(from, file), target);
    }
    report.changes.push(`${LEGACY_DOCUMENTS_DIR}/${file} → ${DOCUMENTS_DIR}/${file}`);
  }
  if (!dryRun) await removeEmptyDirs(from);
}

async function renameMapCanvases(dataDir: string, dryRun: boolean, report: MigrationReport): Promise<void> {
  const file = path.join(dataDir, LAYOUT_FILE);
  if (!fs.existsSync(file)) return;
  const text = await fsp.readFile(file, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    report.problems.push(`${LAYOUT_FILE} is not valid JSON and was left as it is`);
    return;
  }
  const layout = Layout.safeParse(parsed);
  if (!layout.success) {
    report.problems.push(`${LAYOUT_FILE} does not hold positions by canvas and was left as it is`);
    return;
  }
  const legacy = Object.keys(layout.data).filter((canvas) => canvas.startsWith(LEGACY_MAP_CANVAS_PREFIX));
  if (!legacy.length) return;
  const out: Layout = {};
  for (const [canvas, positions] of Object.entries(layout.data)) {
    if (canvas.startsWith(LEGACY_MAP_CANVAS_PREFIX)) continue;
    out[canvas] = { ...positions };
  }
  for (const canvas of legacy) {
    const renamed = MAP_CANVAS_PREFIX + canvas.slice(LEGACY_MAP_CANVAS_PREFIX.length);
    // A position already stored under the new key is the newer one and is kept.
    out[renamed] = { ...layout.data[canvas], ...out[renamed] };
  }
  if (!dryRun) await fsp.writeFile(file, formatJson(canonicalLayout(out)));
  report.changes.push(`${LAYOUT_FILE}: ${legacy.length} canvas key${legacy.length === 1 ? '' : 's'} ${LEGACY_MAP_CANVAS_PREFIX}… → ${MAP_CANVAS_PREFIX}…`);
}

function isDirectory(p: string): boolean {
  return fs.existsSync(p) && fs.statSync(p).isDirectory();
}

/** The files below `dir`, as paths relative to it. */
async function filesIn(dir: string, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await fsp.readdir(path.join(dir, prefix), { withFileTypes: true })) {
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) out.push(...(await filesIn(dir, relative)));
    else out.push(relative);
  }
  return out.sort();
}

/** Removes `dir` and the folders below it that hold no file; a folder with something left in it stays. */
async function removeEmptyDirs(dir: string): Promise<void> {
  for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await removeEmptyDirs(path.join(dir, entry.name));
  }
  if (!(await fsp.readdir(dir)).length) await fsp.rmdir(dir);
}

/** The report as lines for a log, or an empty list when there was nothing to do. */
export function describeMigration(report: MigrationReport, dryRun = false): string[] {
  return [
    ...report.changes.map((c) => `${dryRun ? 'would migrate' : 'migrated'}: ${c}`),
    ...report.problems.map((p) => `migration skipped: ${p}`),
  ];
}
