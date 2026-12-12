import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type ArchWeave, createArchWeave } from '../src/server/app.ts';
import { configFromEnv } from '../src/server/config.ts';
import { describeMigration, migrateDataDir } from '../src/server/migrate.ts';
import { tempDir, tempRepo } from './helpers.ts';

const write = (dir: string, file: string, content: unknown) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), typeof content === 'string' ? content : JSON.stringify(content));
};
const read = (dir: string, file: string) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const GUIDE = { name: 'Guide', blocks: [{ id: 'b-1', md: 'Hi' }] };
const LEGACY_LAYOUT = { 'structure:root': { api: { x: 1, y: 2 } }, 'structure:api': { checkout: { x: 3, y: 4 } } };

const running: ArchWeave[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((a) => a.close()));
});

describe('migrating a data directory', () => {
  it('moves docs/ to documents/ and renames the map canvases in layout.json', async () => {
    const dir = tempDir();
    write(dir, 'docs/guide.json', GUIDE);
    write(dir, 'layout.json', LEGACY_LAYOUT);

    const report = await migrateDataDir(dir);

    expect(report.problems).toEqual([]);
    expect(report.changes).toEqual(['docs/ → documents/', 'layout.json: 2 canvas keys structure:… → map:…']);
    expect(fs.existsSync(path.join(dir, 'docs'))).toBe(false);
    expect(read(dir, 'documents/guide.json')).toEqual(GUIDE);
    expect(read(dir, 'layout.json')).toEqual({ 'map:api': { checkout: { x: 3, y: 4 } }, 'map:root': { api: { x: 1, y: 2 } } });
  });

  it('changes nothing the second time, nor in a current directory', async () => {
    const dir = tempDir();
    write(dir, 'docs/guide.json', GUIDE);
    write(dir, 'layout.json', LEGACY_LAYOUT);
    await migrateDataDir(dir);
    const layout = fs.readFileSync(path.join(dir, 'layout.json'), 'utf8');

    expect(await migrateDataDir(dir)).toEqual({ changes: [], problems: [] });
    expect(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')).toBe(layout);
    expect(await migrateDataDir(path.join(dir, 'missing'))).toEqual({ changes: [], problems: [] });
  });

  it('only reports in a dry run', async () => {
    const dir = tempDir();
    write(dir, 'docs/guide.json', GUIDE);
    write(dir, 'layout.json', LEGACY_LAYOUT);

    const report = await migrateDataDir(dir, { dryRun: true });

    expect(report.changes).toHaveLength(2);
    expect(describeMigration(report, true)[0]).toBe('would migrate: docs/ → documents/');
    expect(fs.existsSync(path.join(dir, 'docs', 'guide.json'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'documents'))).toBe(false);
    expect(read(dir, 'layout.json')).toEqual(LEGACY_LAYOUT);
  });

  it('merges into an existing documents/ and leaves clashing files in docs/', async () => {
    const dir = tempDir();
    write(dir, 'docs/guide.json', GUIDE);
    write(dir, 'docs/setup.json', { name: 'Setup' });
    write(dir, 'documents/guide.json', { name: 'Newer guide' });

    const report = await migrateDataDir(dir);

    expect(report.changes).toEqual(['docs/setup.json → documents/setup.json']);
    expect(report.problems).toEqual(['docs/guide.json left in place: documents/guide.json exists']);
    expect(read(dir, 'documents/guide.json')).toEqual({ name: 'Newer guide' });
    expect(read(dir, 'documents/setup.json')).toEqual({ name: 'Setup' });
    expect(fs.readdirSync(path.join(dir, 'docs'))).toEqual(['guide.json']);
  });

  it('keeps a position already stored under the new key', async () => {
    const dir = tempDir();
    write(dir, 'layout.json', { 'structure:root': { api: { x: 1, y: 1 }, db: { x: 2, y: 2 } }, 'map:root': { api: { x: 9, y: 9 } } });

    await migrateDataDir(dir);

    expect(read(dir, 'layout.json')).toEqual({ 'map:root': { api: { x: 9, y: 9 }, db: { x: 2, y: 2 } } });
  });

  it('leaves a layout.json it cannot read as it is', async () => {
    const dir = tempDir();
    write(dir, 'layout.json', '{ "structure:root": ');

    const report = await migrateDataDir(dir);

    expect(report.problems).toEqual(['layout.json is not valid JSON and was left as it is']);
    expect(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')).toBe('{ "structure:root": ');
  });

  it('runs when the server starts, so an older project opens with its documents and positions', async () => {
    const repoDir = tempRepo({});
    const dataDir = path.join(repoDir, '.archweave');
    write(dataDir, 'model.json', { name: 'Shop', elements: [{ id: 'api', kind: 'service', name: 'API' }] });
    write(dataDir, 'docs/guide.json', GUIDE);
    write(dataDir, 'layout.json', { 'structure:root': { api: { x: 1, y: 2 } } });
    const logs: string[] = [];

    const archweave = await createArchWeave(
      { ...configFromEnv({ ARCHWEAVE_REPO_DIR: repoDir }), port: 0, webDir: path.join(repoDir, 'no-web') },
      { debounceMs: 10, log: (m) => logs.push(m) },
    );
    running.push(archweave);

    const snapshot = archweave.store.snapshot();
    expect(snapshot.model.documents.map((d) => d.id)).toEqual(['guide']);
    expect(snapshot.layout).toEqual({ 'map:root': { api: { x: 1, y: 2 } } });
    expect(logs).toContain('migrated: docs/ → documents/');
  });
});
