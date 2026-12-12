import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { Actor, Diagram, Document as ModelDocument, Id, type JournalEntry } from '../shared/model.ts';
import { canonicalDiagram, canonicalDocument, canonicalLayout, canonicalModel, formatJson } from './canonical.ts';
import { upgradeLayout, upgradeModel, type Upgraded } from './migrate.ts';
import type { Store } from './store.ts';

const MODEL_FILE = 'model.json';
const LAYOUT_FILE = 'layout.json';
const JOURNAL_FILE = path.join('state', 'journal.jsonl');
/** Marks a `reported` entry as a read error, which no file text starts with. */
const UNREADABLE = '\0';

type Document = 'model' | 'layout' | 'journal';
const UPGRADE: Record<'model' | 'layout', (raw: unknown) => Upgraded> = { model: upgradeModel, layout: upgradeLayout };
const FILES: Record<Document, string> = { model: MODEL_FILE, layout: LAYOUT_FILE, journal: JOURNAL_FILE };

const IdLists = z
  .object({
    elements: z.array(z.string()).default([]),
    relations: z.array(z.string()).default([]),
    flows: z.array(z.string()).default([]),
    diagrams: z.array(z.string()).default([]),
    documents: z.array(z.string()).default([]),
    decisions: z.array(z.string()).default([]),
    requirements: z.array(z.string()).default([]),
  })
  .default({ elements: [], relations: [], flows: [], diagrams: [], documents: [], decisions: [], requirements: [] });
const JournalLine = z.object({
  revision: z.number().int().positive(),
  firstRevision: z.number().int().positive().optional(),
  at: z.string(),
  actor: Actor,
  summary: z.string(),
  created: IdLists,
  updated: IdLists,
  removed: IdLists,
});

export interface Loaded {
  model?: unknown;
  /** The readable diagram files, by file name. */
  diagrams: Diagram[];
  /** The readable document files, by file name. */
  documents: ModelDocument[];
  layout?: unknown;
  journal: JournalEntry[];
}

export interface PersistenceOptions {
  debounceMs?: number;
  /** Model name used when there is no model.json yet. */
  defaultName?: string;
  log?: (message: string) => void;
}

/** What the per-item file collections need from the persistence that holds them. */
interface FileHost {
  readonly dataDir: string;
  /** What this process last read or wrote, by relative path, to tell its own writes from outside edits. */
  readonly known: Record<string, string | undefined>;
  log(message: string): void;
  readText(relative: string): Promise<string | undefined>;
  writeFile(relative: string, content: string): Promise<void>;
  scheduleReload(): void;
}

interface ItemSpec<T extends { id: string }> {
  /** The directory beside model.json, one `<id>.json` per item. */
  dir: string;
  noun: string;
  schema: z.ZodType<T>;
  canonical: (item: T) => unknown;
}

interface ItemFileTexts {
  texts: Map<string, string>;
  /** Ids of files that exist but could not be read. */
  unreadable: Set<string>;
}

/** Items taken over from disk: what was read per id, undefined for a deleted file. */
type Taken<T> = Map<string, { text: string; item: T } | undefined>;

/**
 * A collection stored one file per item (diagrams, documents): canonical writes of what changed, deletes of
 * what was removed, and the takeover of files added, changed or deleted on disk.
 */
class ItemFiles<T extends { id: string }> {
  /** An edit of the collection is not written yet. */
  pending = false;
  private watcher?: fs.FSWatcher;
  /**
   * Per item this process read into the store or wrote: its canonical text at that time. An item whose
   * current canonical text differs has an edit that is not saved yet; its keys are the files this process may delete.
   * Kept apart from `known`, the raw file text, because a valid item file need not be canonically formatted.
   */
  private saved = new Map<string, string>();
  /** Files already reported as skipped, by their text, so a reload does not report them again. */
  private reported: Record<string, string> = {};

  constructor(
    private spec: ItemSpec<T>,
    private host: FileHost,
  ) {}

  get dir(): string {
    return this.spec.dir;
  }

  private file(id: string): string {
    return path.join(this.spec.dir, `${id}.json`);
  }

  private text(item: T): string {
    return formatJson(this.spec.canonical(item));
  }

  async load(): Promise<T[]> {
    const items: T[] = [];
    for (const [id, text] of (await this.readFiles()).texts) {
      const item = this.parse(id, text);
      if (!item) continue;
      items.push(item);
      this.host.known[this.file(id)] = text;
      this.saved.set(id, this.text(item));
    }
    return items;
  }

  /** (Re)starts watching the directory, which appears with the first item and may go and come back with a checkout. */
  watch(): void {
    this.watcher?.close();
    this.watcher = undefined;
    const dir = path.join(this.host.dataDir, this.spec.dir);
    if (!fs.existsSync(dir)) return;
    try {
      const watcher = fs.watch(dir, (_event, filename) => {
        const name = filename?.toString();
        if (!name || name.endsWith('.json')) this.host.scheduleReload();
      });
      watcher.on('error', () => {
        watcher.close();
        if (this.watcher === watcher) this.watcher = undefined;
        this.host.scheduleReload();
      });
      this.watcher = watcher;
    } catch (error) {
      this.host.log(`archweave: cannot watch ${dir}: ${(error as Error).message}`);
    }
  }

  close(): void {
    this.watcher?.close();
  }

  /** Writes the files whose item changed since it was last read or written and deletes the files of removed items. */
  async write(items: readonly T[]): Promise<void> {
    const wanted = new Map(items.map((item) => [item.id, this.text(item)]));
    for (const [id, text] of wanted) {
      if (this.saved.get(id) === text) continue;
      await this.host.writeFile(this.file(id), text);
      this.saved.set(id, text);
    }
    for (const id of [...this.saved.keys()]) {
      if (wanted.has(id)) continue;
      await fsp.rm(path.join(this.host.dataDir, this.file(id)), { force: true });
      delete this.host.known[this.file(id)];
      this.saved.delete(id);
    }
  }

  /**
   * The store's items with the outside edits of their files taken over: files added, changed or deleted since
   * this process last read or wrote them. Undefined when there is none. An item with an edit that is not saved
   * yet keeps the edit; a file that cannot be read, or holds no valid item, keeps the item as it is.
   */
  changed(current: readonly T[], files: ItemFileTexts): { list: T[]; taken: Taken<T> } | undefined {
    const next = new Map(current.map((item) => [item.id, item]));
    const taken: Taken<T> = new Map();
    for (const id of new Set([...files.texts.keys(), ...this.saved.keys()])) {
      const file = this.file(id);
      const text = files.texts.get(id);
      if (files.unreadable.has(id) || text === this.host.known[file]) continue;
      const mine = next.get(id);
      if (this.pending && (mine && this.text(mine)) !== this.saved.get(id)) {
        this.host.log(`archweave: ${file} changed on disk while an edit was not saved yet; keeping the edit, it overwrites the file.`);
        continue;
      }
      const item = text === undefined ? undefined : this.parse(id, text);
      if (text !== undefined && !item) continue;
      if (item) next.set(id, item);
      else next.delete(id);
      taken.set(id, item && { text: text!, item });
    }
    return taken.size ? { list: [...next.values()], taken } : undefined;
  }

  /** Records what a takeover read, once the store accepted it. */
  took(taken: Taken<T> | undefined): void {
    for (const [id, entry] of taken ?? []) {
      this.host.known[this.file(id)] = entry?.text;
      if (entry) this.saved.set(id, this.text(entry.item));
      else this.saved.delete(id);
    }
  }

  /**
   * The text of every `<id>.json` in the directory, by id, sorted. Files with another kind of name are
   * skipped with a log line. Only a file that does not exist counts as absent: one that is there but cannot be
   * read is named in `unreadable`, with a log line, so a permission or I/O error is never taken for a deletion.
   */
  async readFiles(): Promise<ItemFileTexts> {
    const files: ItemFileTexts = { texts: new Map(), unreadable: new Set() };
    let names: string[];
    try {
      names = (await fsp.readdir(path.join(this.host.dataDir, this.spec.dir))).filter((name) => name.endsWith('.json')).sort();
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return files;
      throw error;
    }
    for (const name of names) {
      const id = name.slice(0, -'.json'.length);
      const file = this.file(id);
      if (!Id.safeParse(id).success) {
        this.skip(file, '', `the file name is not a ${this.spec.noun} id (lowercase letters, digits, ".", "_" or "-")`);
        continue;
      }
      try {
        const text = await this.host.readText(file);
        if (text !== undefined) files.texts.set(id, text);
        if (this.reported[file]?.startsWith(UNREADABLE)) delete this.reported[file];
      } catch (error) {
        files.unreadable.add(id);
        this.skip(file, `${UNREADABLE}${(error as Error).message}`, `it cannot be read: ${(error as Error).message}`);
      }
    }
    return files;
  }

  /** The item a file holds, with the file name as its id; undefined, with a log line, when the file holds none. */
  private parse(id: string, text: string): T | undefined {
    const file = this.file(id);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (error) {
      return this.skip(file, text, `not valid JSON: ${(error as Error).message}`);
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return this.skip(file, text, 'not a JSON object');
    const version = (value as { version?: unknown }).version;
    if (version !== undefined && version !== 1) return this.skip(file, text, `version ${JSON.stringify(version)} is not supported, this server reads version 1`);
    const parsed = this.spec.schema.safeParse({ ...value, id });
    if (!parsed.success) return this.skip(file, text, describeInvalid(parsed.error));
    delete this.reported[file];
    return parsed.data;
  }

  private skip(file: string, text: string, reason: string): undefined {
    if (this.reported[file] !== text) this.host.log(`archweave: skipped ${file}: ${reason}`);
    this.reported[file] = text;
    return undefined;
  }
}

/**
 * Keeps the data directory in sync with the store: debounced atomic writes in a
 * stable format, and reloads when the files change on disk for another reason.
 */
export class Persistence implements FileHost {
  private store?: Store;
  private unsubscribe?: () => void;
  private watcher?: fs.FSWatcher;
  private timer?: NodeJS.Timeout;
  private reloadTimer?: NodeJS.Timeout;
  private pending: Record<Document, boolean> = { model: false, layout: false, journal: false };
  private writing: Promise<void> = Promise.resolve();
  readonly known: Record<string, string | undefined> = {};
  private readonly diagrams = new ItemFiles<Diagram>({ dir: 'diagrams', noun: 'diagram', schema: Diagram, canonical: canonicalDiagram }, this);
  private readonly documents = new ItemFiles<ModelDocument>({ dir: 'docs', noun: 'document', schema: ModelDocument, canonical: canonicalDocument }, this);
  private readonly debounceMs: number;
  readonly log: (message: string) => void;

  constructor(
    readonly dataDir: string,
    private options: PersistenceOptions = {},
  ) {
    this.debounceMs = options.debounceMs ?? 150;
    this.log = options.log ?? ((message) => console.warn(message));
  }

  async load(): Promise<Loaded> {
    await fsp.mkdir(path.join(this.dataDir, 'state'), { recursive: true });
    const ignore = path.join(this.dataDir, '.gitignore');
    if (!fs.existsSync(ignore)) await fsp.writeFile(ignore, 'state/\n');
    const model = UPGRADE.model(await this.readJson(MODEL_FILE)).value;
    const layout = UPGRADE.layout(await this.readJson(LAYOUT_FILE)).value;
    return {
      model: model ?? (this.options.defaultName ? this.emptyModel() : undefined),
      diagrams: await this.diagrams.load(),
      documents: await this.documents.load(),
      layout,
      journal: await this.readJournal(),
    };
  }

  /** Starts writing store changes to disk and reloading outside edits into the store. */
  attach(store: Store): void {
    this.store = store;
    this.unsubscribe = store.subscribe((change) => {
      if (change.cause === 'reload') return;
      if (change.modelChanged) this.pending.model = this.diagrams.pending = this.documents.pending = true;
      if (change.layoutChanged) this.pending.layout = true;
      if (change.entry) this.pending.journal = true;
      this.schedule();
    });
    const collections = [this.diagrams, this.documents];
    try {
      this.watcher = fs.watch(this.dataDir, (_event, filename) => {
        const name = filename?.toString();
        const collection = collections.find((c) => c.dir === name);
        collection?.watch();
        if (name === MODEL_FILE || name === LAYOUT_FILE || collection) this.scheduleReload();
      });
      this.watcher.on('error', (error) => this.log(`archweave: watching ${this.dataDir} failed: ${error.message}`));
    } catch (error) {
      this.log(`archweave: cannot watch ${this.dataDir}: ${(error as Error).message}`);
    }
    for (const c of collections) c.watch();
  }

  /** Writes anything pending now. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const run = this.writing.catch(() => undefined).then(() => this.writePending());
    this.writing = run;
    await run;
  }

  async close(): Promise<void> {
    this.unsubscribe?.();
    this.watcher?.close();
    this.diagrams.close();
    this.documents.close();
    clearTimeout(this.reloadTimer);
    await this.flush();
  }

  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.flush().catch((error) => this.log(`archweave: saving failed: ${(error as Error).message}`));
    }, this.debounceMs);
  }

  /** Writes the pending documents. A document that fails to write stays pending for the next flush. */
  private async writePending(): Promise<void> {
    if (!this.store) return;
    const store = this.store;
    const { model, layout } = store.snapshot();
    // The snapshot and every pending flag are taken together, before the first await: an edit that lands
    // during the writes sets its flags again and is written by the next flush.
    const pending = this.pending;
    this.pending = { model: false, layout: false, journal: false };
    const items = { diagrams: this.diagrams.pending, documents: this.documents.pending };
    this.diagrams.pending = this.documents.pending = false;
    const content: Record<Document, () => string> = {
      model: () => formatJson(canonicalModel(model)),
      layout: () => formatJson(canonicalLayout(layout)),
      journal: () => store.journal().map((e) => `${JSON.stringify(e)}\n`).join(''),
    };
    let failure: unknown;
    for (const doc of ['model', 'layout', 'journal'] as const) {
      if (!pending[doc]) continue;
      try {
        await this.writeFile(FILES[doc], content[doc]());
      } catch (error) {
        this.pending[doc] = true;
        failure ??= error;
      }
    }
    const write = async <T extends { id: string }>(files: ItemFiles<T>, wanted: boolean, list: readonly T[]) => {
      if (!wanted) return;
      try {
        await files.write(list);
      } catch (error) {
        files.pending = true;
        failure ??= error;
      }
    };
    await write(this.diagrams, items.diagrams, model.diagrams);
    await write(this.documents, items.documents, model.documents);
    if (failure) throw failure;
  }

  async writeFile(relative: string, content: string): Promise<void> {
    const target = path.join(this.dataDir, relative);
    const temp = `${target}.${process.pid}.tmp`;
    await fsp.mkdir(path.dirname(target), { recursive: true });
    try {
      await fsp.writeFile(temp, content);
      await fsp.rename(temp, target);
    } catch (error) {
      await fsp.rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
    this.known[relative] = content;
  }

  scheduleReload(): void {
    clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => {
      this.writing = this.writing
        .catch(() => undefined)
        .then(() => this.reloadIfChanged())
        .catch((error) => this.log(`archweave: reload failed: ${(error as Error).message}`));
    }, 100);
  }

  /**
   * Takes over the documents that changed on disk since this process last read or wrote them.
   * A document with an edit that is not saved yet keeps the edit; the next write overwrites the file.
   * Everything is read first: from the last read to `store.replace` nothing is awaited, so no edit can
   * land between the decision that a document has none pending and the takeover that would discard it.
   */
  private async reloadIfChanged(): Promise<void> {
    if (!this.store) return;
    const texts = { model: await this.readText(MODEL_FILE), layout: await this.readText(LAYOUT_FILE) };
    const diagramFiles = await this.diagrams.readFiles();
    const documentFiles = await this.documents.readFiles();

    const parsed: { model?: unknown; layout?: unknown } = {};
    for (const doc of ['model', 'layout'] as const) {
      const text = texts[doc];
      if (text === this.known[FILES[doc]]) continue;
      if (this.pending[doc]) {
        this.log(`archweave: ${FILES[doc]} changed on disk while an edit was not saved yet; keeping the edit, it overwrites the file.`);
        continue;
      }
      try {
        if (text === undefined) parsed[doc] = doc === 'model' ? this.emptyModel() : {};
        else {
          // A file from an older version (a pull while the server runs) is read in the current form; the next save writes it so.
          const upgraded = UPGRADE[doc](JSON.parse(text));
          if (upgraded.changes.length) this.log(`archweave: read ${FILES[doc]} from an older version: ${upgraded.changes.join(', ')}`);
          parsed[doc] = upgraded.value;
        }
      } catch (error) {
        this.log(`archweave: ignoring unreadable ${FILES[doc]} on disk: ${(error as Error).message}`);
      }
    }
    const current = this.store.snapshot().model;
    const diagrams = this.diagrams.changed(current.diagrams, diagramFiles);
    const documents = this.documents.changed(current.documents, documentFiles);
    if (parsed.model === undefined && parsed.layout === undefined && !diagrams && !documents) return;
    try {
      this.store.replace(parsed.model, parsed.layout, diagrams?.list, documents?.list);
    } catch (error) {
      this.log(`archweave: ignoring the change on disk: ${describeInvalid(error)}`);
      return;
    }
    for (const doc of ['model', 'layout'] as const) if (parsed[doc] !== undefined) this.known[FILES[doc]] = texts[doc];
    this.diagrams.took(diagrams?.taken);
    this.documents.took(documents?.taken);
  }

  private emptyModel(): unknown {
    return this.options.defaultName ? { name: this.options.defaultName } : {};
  }

  async readText(relative: string): Promise<string | undefined> {
    try {
      return await fsp.readFile(path.join(this.dataDir, relative), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  private async readJson(relative: string): Promise<unknown> {
    const text = await this.readText(relative);
    this.known[relative] = text;
    if (text === undefined) return undefined;
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error(`${path.join(this.dataDir, relative)} is not valid JSON: ${(error as Error).message}`);
    }
  }

  private async readJournal(): Promise<JournalEntry[]> {
    const text = await this.readText(JOURNAL_FILE);
    if (!text) return [];
    const entries: JournalEntry[] = [];
    text.split('\n').forEach((line, i) => {
      if (!line.trim()) return;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        this.log(`archweave: skipped journal line ${i + 1}: not JSON`);
        return;
      }
      const entry = JournalLine.safeParse(value);
      if (entry.success) entries.push(entry.data);
      else this.log(`archweave: skipped journal line ${i + 1}: ${entry.error.issues.map((issue) => `${issue.path.join('.') || 'entry'}: ${issue.message}`).join('; ')}`);
    });
    return entries;
  }
}

function describeInvalid(error: unknown): string {
  const issues = (error as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
  if (issues) return issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  return (error as Error).message;
}
