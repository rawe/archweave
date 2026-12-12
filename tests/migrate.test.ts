/** TEMPORARY: tests the data migration in `scripts/migrate-data-dir.ts` and are removed with it. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type ArchWeave, createArchWeave } from '../src/server/app.ts';
import { configFromEnv } from '../src/server/config.ts';
import { describeMigration, migrateDataDir, upgradeModel } from '../scripts/migrate-data-dir.ts';
import { tempDir, tempRepo } from './helpers.ts';

const write = (dir: string, file: string, content: unknown) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), typeof content === 'string' ? content : JSON.stringify(content));
};
const read = (dir: string, file: string) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const GUIDE = { name: 'Guide', blocks: [{ id: 'b-1', md: 'Hi' }] };
const LEGACY_MODEL = {
  version: 1,
  name: 'Shop',
  elements: [
    { id: 'api', kind: 'service', name: 'API' },
    { id: 'order', kind: 'data', name: 'Order', parentId: 'api', fields: [{ name: 'id', type: 'uuid' }] },
    { id: 'web', kind: 'app', name: 'Web' },
  ],
  flows: [{ id: 'place-order', name: 'Place order', steps: [{ from: 'web', to: 'api', label: 'POST /orders', dataIds: ['order'] }] }],
  relations: [{ id: 'web-calls-api', from: 'web', to: 'api', kind: 'calls', dataIds: ['order'], label: 'REST' }],
};
const LEGACY_LAYOUT = { 'structure:root': { api: { x: 1, y: 2 } }, 'structure:api': { checkout: { x: 3, y: 4 } } };

const running: ArchWeave[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((a) => a.close()));
});

describe('migrating a data directory', () => {
  it('renames the map canvases in layout.json and leaves docs/ as it is', async () => {
    const dir = tempDir();
    write(dir, 'docs/guide.json', GUIDE);
    write(dir, 'layout.json', LEGACY_LAYOUT);

    const report = await migrateDataDir(dir);

    expect(report.problems).toEqual([]);
    expect(report.changes).toEqual(['layout.json: 2 canvas keys structure:… → map:…']);
    expect(read(dir, 'docs/guide.json')).toEqual(GUIDE);
    expect(fs.existsSync(path.join(dir, 'documents'))).toBe(false);
    expect(read(dir, 'layout.json')).toEqual({ 'map:api': { checkout: { x: 3, y: 4 } }, 'map:root': { api: { x: 1, y: 2 } } });
  });

  it('turns kind data into schema and dataIds into schemaIds in model.json, keeping every key in its place', async () => {
    const dir = tempDir();
    write(dir, 'model.json', LEGACY_MODEL);

    const report = await migrateDataDir(dir);

    expect(report.changes).toEqual(['model.json: 1 element of kind data → schema', 'model.json: 2 lists dataIds → schemaIds']);
    const model = read(dir, 'model.json');
    expect(model.elements[1]).toEqual({ ...LEGACY_MODEL.elements[1], kind: 'schema' });
    expect(Object.keys(model.relations[0])).toEqual(['id', 'from', 'to', 'kind', 'schemaIds', 'label']);
    expect(model.relations[0].schemaIds).toEqual(['order']);
    expect(model.flows[0].steps[0]).toEqual({ from: 'web', to: 'api', label: 'POST /orders', schemaIds: ['order'] });
    expect(JSON.stringify(model)).not.toMatch(/dataIds|"data"/);
  });

  it('joins a list already under the new name and leaves what it does not know alone', () => {
    const { value } = upgradeModel({ relations: [{ id: 'r', schemaIds: ['a'], dataIds: ['a', 'b'] }], extra: { kind: 'data' } });
    expect(value).toEqual({ relations: [{ id: 'r', schemaIds: ['a', 'b'] }], extra: { kind: 'data' } });
    expect(upgradeModel('not a model')).toEqual({ value: 'not a model', changes: [] });
  });

  it('changes nothing the second time, nor in a current directory', async () => {
    const dir = tempDir();
    write(dir, 'model.json', LEGACY_MODEL);
    write(dir, 'layout.json', LEGACY_LAYOUT);
    await migrateDataDir(dir);
    const model = fs.readFileSync(path.join(dir, 'model.json'), 'utf8');
    const layout = fs.readFileSync(path.join(dir, 'layout.json'), 'utf8');

    expect(await migrateDataDir(dir)).toEqual({ changes: [], problems: [] });
    expect(fs.readFileSync(path.join(dir, 'model.json'), 'utf8')).toBe(model);
    expect(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')).toBe(layout);
    expect(await migrateDataDir(path.join(dir, 'missing'))).toEqual({ changes: [], problems: [] });
  });

  it('only reports in a dry run', async () => {
    const dir = tempDir();
    write(dir, 'model.json', LEGACY_MODEL);
    write(dir, 'layout.json', LEGACY_LAYOUT);

    const report = await migrateDataDir(dir, { dryRun: true });

    expect(describeMigration(report, true)).toEqual([
      'would migrate: model.json: 1 element of kind data → schema',
      'would migrate: model.json: 2 lists dataIds → schemaIds',
      'would migrate: layout.json: 2 canvas keys structure:… → map:…',
    ]);
    expect(read(dir, 'model.json')).toEqual(LEGACY_MODEL);
    expect(read(dir, 'layout.json')).toEqual(LEGACY_LAYOUT);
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

  it('runs once as a command before the new version starts, which then opens the project with its schemas and positions', async () => {
    const repoDir = tempRepo({});
    const dataDir = path.join(repoDir, '.archweave');
    write(dataDir, 'model.json', LEGACY_MODEL);
    write(dataDir, 'docs/guide.json', GUIDE);
    write(dataDir, 'layout.json', { 'structure:root': { api: { x: 1, y: 2 } } });

    const output = execFileSync(path.resolve('node_modules/.bin/tsx'), [path.resolve('scripts/migrate-data-dir.ts'), dataDir], { encoding: 'utf8' });
    expect(output).toContain('migrated: model.json: 1 element of kind data → schema');
    expect(output).toContain('migrated: layout.json: 1 canvas key structure:… → map:…');

    const logs: string[] = [];

    const archweave = await createArchWeave(
      { ...configFromEnv({ ARCHWEAVE_REPO_DIR: repoDir }), port: 0, webDir: path.join(repoDir, 'no-web') },
      { debounceMs: 10, log: (m) => logs.push(m) },
    );
    running.push(archweave);

    const snapshot = archweave.store.snapshot();
    expect(snapshot.model.documents.map((d) => d.id)).toEqual(['guide']);
    expect(snapshot.layout).toEqual({ 'map:root': { api: { x: 1, y: 2 } } });
    expect(snapshot.model.elements.find((e) => e.id === 'order')!.kind).toBe('schema');
    expect(snapshot.model.relations[0]!.schemaIds).toEqual(['order']);
    expect(snapshot.model.flows[0]!.steps[0]!.schemaIds).toEqual(['order']);
    expect(logs).toEqual([]);
  });
});
