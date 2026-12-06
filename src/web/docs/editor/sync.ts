/**
 * Keeps one open page and the server in step (the impure half; the decisions are in `syncPlan.ts`).
 *
 * The editor is the working copy. 400 ms after the last change the changed blocks go out as one
 * `DocumentPatch`, one patch at a time. Server snapshots are merged block by block once no patch is in flight
 * and the snapshot holds the last acknowledged one; remote changes skip the undo history and leave the caret
 * in its block. A block both sides changed becomes a conflict the human settles; a rejected patch is sent once
 * more without the blocks in conflict. Closing keeps the editor's last state and sends it after the patch in flight.
 */
import type { Editor } from '@tiptap/core';
import type { MarkdownManager } from '@tiptap/markdown';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { type Selection, TextSelection } from '@tiptap/pm/state';
import { api, ApiError } from '../../api.ts';
import { getState, receiveSnapshot, setState, toast, useStore } from '../../state/store.ts';
import { type Block, blockToNodes, editorBlocks, loadedForm, sameBlock } from './blocks.ts';
import { diffBlocks, type MergePlan, planMerge } from './syncPlan.ts';

export const FLUSH_MS = 400;

export interface SyncStatus {
  /** Blocks in conflict: id → the server's version. */
  conflicts: Map<string, Block>;
  /** An edit is not on the server yet. */
  unsaved: boolean;
}

export class PageSync {
  private known: Block[];
  private conflicts = new Map<string, Block>();
  private timer?: ReturnType<typeof setTimeout>;
  private inFlight = false;
  private again = false;
  /** The revision of the last acknowledged patch; older snapshots are not merged. */
  private ackRevision = 0;
  private failedOnce = false;
  private unsubscribe: () => void;
  private listeners = new Set<() => void>();
  private status: SyncStatus = { conflicts: this.conflicts, unsaved: false };
  private closed = false;
  /** The editor's blocks when the page was closed; the editor may be gone by the time they are sent. */
  private draft?: Block[];
  /** Taken while the editor lives: a destroyed editor has no schema, and a closed page still compares blocks. */
  private schema: Schema;
  private form = (block: Block) => loadedForm(block, this.schema, this.markdown);

  constructor(
    readonly docId: string,
    private editor: Editor,
    private markdown: MarkdownManager,
    initial: readonly Block[],
  ) {
    this.known = [...initial];
    this.schema = editor.schema;
    let last = getState().server;
    this.unsubscribe = useStore.subscribe((s) => {
      if (s.server === last) return;
      last = s.server;
      this.onServer();
    });
  }

  /** The editor changed; the change goes out after a pause. */
  changed(): void {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), FLUSH_MS);
    this.setStatus({ unsaved: true });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getStatus = (): SyncStatus => this.status;

  /** Settles a conflict: keep the human's text (written over the server's on purpose) or take the server's. */
  resolve(id: string, choice: 'mine' | 'theirs'): void {
    const theirs = this.conflicts.get(id);
    if (!theirs) return;
    this.conflicts.delete(id);
    this.known = this.known.map((b) => (b.id === id ? theirs : b));
    if (choice === 'theirs') this.applyPlan({ ops: [{ op: 'replace', block: theirs }], known: this.known, conflicts: new Map() });
    this.setStatus({ conflicts: new Map(this.conflicts) });
    void this.flush();
  }

  /**
   * The block's Markdown as the server holds it while the editor shows just that; otherwise (unsent edits) what
   * the editor would write for it. The agent's selection hint is offered only when this matches the stored text.
   */
  shownText(id: string): string | undefined {
    const mine = this.current().find((b) => b.id === id);
    const was = this.known.find((b) => b.id === id);
    if (!mine || mine.embed) return undefined;
    return was && sameBlock(mine, this.form(was)) ? (was.md ?? '') : (mine.md ?? '');
  }

  /** Stops following the server and sends the editor's last state, after the patch in flight if there is one. */
  close(): void {
    if (this.closed) return;
    clearTimeout(this.timer);
    this.draft = this.current();
    this.closed = true;
    this.unsubscribe();
    void this.flush();
  }

  private current(): Block[] {
    return this.draft ?? editorBlocks(this.editor.state.doc, this.markdown);
  }

  private diff(current: readonly Block[]) {
    return diffBlocks(this.docId, this.known, current, new Set(this.conflicts.keys()), this.form);
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.inFlight) {
      this.again = true;
      return;
    }
    const current = this.current();
    const patch = this.diff(current);
    if (!patch) {
      this.setStatus({ unsaved: false });
      return;
    }
    this.inFlight = true;
    let retry = false;
    try {
      const result = await api.applyChanges({ documents: [patch] });
      this.ackRevision = result.revision;
      this.failedOnce = false;
      // What was sent is what the server holds now (the same patch code runs on both sides); blocks not sent
      // and blocks in conflict keep what was known of them.
      const before = new Map(this.known.map((b) => [b.id, b]));
      this.known = current
        .filter((b) => !this.conflicts.has(b.id) || before.has(b.id))
        .map((b) => {
          const was = before.get(b.id);
          if (!was) return b;
          if (this.conflicts.has(b.id) || sameBlock(b, this.form(was))) return was;
          // Only the sources went out: the text stays as stored.
          return !b.embed && !was.embed && b.md === this.form(was).md ? { ...b, md: was.md } : b;
        });
      setState({ humanChanged: true });
    } catch (error) {
      if (!(error instanceof ApiError)) toast({ tone: 'error', text: 'Could not reach the ArchWeave server.' });
      else if (!this.failedOnce && !/changed since it was read|there is no block/.test(error.message)) toast({ tone: 'error', text: 'The page could not be saved', detail: error.message });
      // A rejected patch usually means someone else changed a block: fetch the truth, merge it, and send the
      // rest (without the blocks now in conflict) once more.
      retry = error instanceof ApiError && !this.failedOnce;
      this.failedOnce = true;
      await api
        .snapshot()
        .then((s) => receiveSnapshot(s))
        .catch(() => undefined);
    } finally {
      this.inFlight = false;
    }
    this.onServer();
    if (this.again || retry) {
      this.again = false;
      if (this.closed || retry) void this.flush();
      else this.changed();
    } else if (!this.timer) this.setStatus({ unsaved: !!this.diff(this.current()) });
  }

  private onServer(): void {
    if (this.inFlight) return;
    const server = getState().server;
    if (!server || server.revision < this.ackRevision) return;
    const doc = server.model.documents.find((d) => d.id === this.docId);
    if (!doc) return;
    const plan = planMerge(this.known, doc.blocks, this.current(), this.form);
    // Once closed, only `known` and the conflicts follow the server; the editor is left alone.
    if (!this.closed) this.applyPlan(plan);
    this.known = plan.known;
    // Conflicts settle themselves when both sides end up with the same text.
    const after = new Map(this.current().map((b) => [b.id, b]));
    const next = new Map([...this.conflicts].filter(([id]) => after.has(id)));
    for (const [id, theirs] of plan.conflicts) next.set(id, theirs);
    for (const [id, theirs] of next) if (sameBlock(after.get(id), this.form(theirs))) next.delete(id);
    if (next.size !== this.conflicts.size || [...next].some(([id, b]) => this.conflicts.get(id) !== b)) {
      this.conflicts = next;
      this.setStatus({ conflicts: new Map(next) });
    }
  }

  /** Applies remote changes to the editor in one transaction outside the undo history; the caret stays in its block. */
  private applyPlan(plan: MergePlan): void {
    if (!plan.ops.length && !plan.order) return;
    const { state } = this.editor;
    const schema = this.schema;
    const tr = state.tr;
    const caret = caretInBlocks(state.selection);
    const find = (id: string): { pos: number; node: PMNode } | undefined => {
      let found: { pos: number; node: PMNode } | undefined;
      tr.doc.forEach((node, pos) => {
        if (!found && node.attrs.id === id) found = { pos, node };
      });
      return found;
    };
    const nodes = (block: Block) => blockToNodes(block, this.markdown).map((json) => schema.nodeFromJSON(json));
    for (const op of plan.ops) {
      if (op.op === 'replace') {
        const at = find(op.block.id);
        if (at) tr.replaceWith(at.pos, at.pos + at.node.nodeSize, nodes(op.block));
      } else if (op.op === 'remove') {
        const at = find(op.id);
        if (at) tr.delete(at.pos, at.pos + at.node.nodeSize);
      } else {
        const anchor = op.after ? find(op.after) : undefined;
        tr.insert(anchor ? anchor.pos + anchor.node.nodeSize : 0, nodes(op.block));
      }
    }
    if (plan.order) {
      let pos = 0;
      for (const id of plan.order) {
        const at = find(id);
        if (!at) continue;
        if (at.pos !== pos) {
          tr.delete(at.pos, at.pos + at.node.nodeSize);
          tr.insert(pos, at.node);
        }
        pos += at.node.nodeSize;
      }
    }
    if (!tr.docChanged) return;
    if (caret) {
      // Replacing or moving the caret's block would map the caret out of it, into the next block.
      const at = (end: { id: string; offset: number }) => {
        const block = find(end.id);
        return block && block.pos + Math.max(1, Math.min(end.offset, block.node.nodeSize - 1));
      };
      const anchor = at(caret.anchor);
      const head = at(caret.head);
      if (anchor !== undefined && head !== undefined) tr.setSelection(TextSelection.between(tr.doc.resolve(anchor), tr.doc.resolve(head)));
    }
    tr.setMeta('addToHistory', false);
    tr.setMeta('remote', true);
    this.editor.view.dispatch(tr);
  }

  private setStatus(change: Partial<SyncStatus>): void {
    const next = { ...this.status, ...change };
    if (next.unsaved === this.status.unsaved && next.conflicts === this.status.conflicts) return;
    this.status = next;
    for (const listener of this.listeners) listener();
  }
}

/** A text selection as block id and offset into the block at both ends; undefined for other selections. */
function caretInBlocks(selection: Selection): { anchor: { id: string; offset: number }; head: { id: string; offset: number } } | undefined {
  if (!(selection instanceof TextSelection)) return undefined;
  const end = (pos: number) => {
    const $pos = selection.$anchor.doc.resolve(pos);
    const id = $pos.depth >= 1 ? ($pos.node(1).attrs.id as string | null) : null;
    return id ? { id, offset: pos - $pos.before(1) } : undefined;
  };
  const anchor = end(selection.anchor);
  const head = end(selection.head);
  return anchor && head ? { anchor, head } : undefined;
}
