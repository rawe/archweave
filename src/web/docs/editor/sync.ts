/**
 * Keeps one open page and the server in step (the impure half; the decisions are in `syncPlan.ts`).
 *
 * The editor is the working copy. 400 ms after the last change the changed blocks go out as one
 * `DocumentPatch`, one patch at a time. Server snapshots are merged block by block once no patch is in flight
 * and the snapshot holds the last acknowledged one; remote changes skip the undo history and leave the caret
 * where it is. A block both sides changed becomes a conflict the human settles.
 */
import type { Editor } from '@tiptap/core';
import type { MarkdownManager } from '@tiptap/markdown';
import type { Node as PMNode } from '@tiptap/pm/model';
import { api, ApiError } from '../../api.ts';
import { getState, receiveSnapshot, setState, toast, useStore } from '../../state/store.ts';
import { type Block, blockToNodes, editorBlocks } from './blocks.ts';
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

  constructor(
    readonly docId: string,
    private editor: Editor,
    private markdown: MarkdownManager,
    initial: readonly Block[],
  ) {
    this.known = [...initial];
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

  /** Sends what is pending right away and stops following the server. */
  close(): void {
    if (this.closed) return;
    clearTimeout(this.timer);
    void this.flush().finally(() => {
      this.closed = true;
      this.unsubscribe();
    });
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.inFlight) {
      this.again = true;
      return;
    }
    const current = editorBlocks(this.editor.state.doc, this.markdown);
    const patch = diffBlocks(this.docId, this.known, current, new Set(this.conflicts.keys()));
    if (!patch) {
      this.setStatus({ unsaved: false });
      return;
    }
    this.inFlight = true;
    try {
      const result = await api.applyChanges({ documents: [patch] });
      this.ackRevision = result.revision;
      this.failedOnce = false;
      // What was sent is what the server holds now (the same patch code runs on both sides).
      const held = new Map(this.known.filter((b) => this.conflicts.has(b.id)).map((b) => [b.id, b]));
      this.known = current.filter((b) => !this.conflicts.has(b.id) || held.has(b.id)).map((b) => held.get(b.id) ?? b);
      setState({ humanChanged: true });
    } catch (error) {
      if (!(error instanceof ApiError)) toast({ tone: 'error', text: 'Could not reach the ArchWeave server.' });
      else if (!this.failedOnce && !/changed since it was read|there is no block/.test(error.message)) toast({ tone: 'error', text: 'The page could not be saved', detail: error.message });
      this.failedOnce = true;
      // A rejected patch usually means someone else changed a block: fetch the truth and merge it.
      await api
        .snapshot()
        .then((s) => receiveSnapshot(s))
        .catch(() => undefined);
    } finally {
      this.inFlight = false;
    }
    this.onServer();
    if (this.again) {
      this.again = false;
      this.changed();
    } else if (!this.timer) this.setStatus({ unsaved: !!diffBlocks(this.docId, this.known, editorBlocks(this.editor.state.doc, this.markdown), new Set(this.conflicts.keys())) });
  }

  private onServer(): void {
    if (this.inFlight || this.closed) return;
    const server = getState().server;
    if (!server || server.revision < this.ackRevision) return;
    const doc = server.model.documents.find((d) => d.id === this.docId);
    if (!doc) return;
    const current = editorBlocks(this.editor.state.doc, this.markdown);
    const plan = planMerge(this.known, doc.blocks, current);
    this.applyPlan(plan);
    this.known = plan.known;
    // Conflicts settle themselves when both sides end up with the same text.
    const after = new Map(editorBlocks(this.editor.state.doc, this.markdown).map((b) => [b.id, b]));
    const next = new Map([...this.conflicts].filter(([id]) => after.has(id)));
    for (const [id, theirs] of plan.conflicts) next.set(id, theirs);
    for (const [id, theirs] of next) if (JSON.stringify(after.get(id)) === JSON.stringify(theirs)) next.delete(id);
    if (next.size !== this.conflicts.size || [...next].some(([id, b]) => this.conflicts.get(id) !== b)) {
      this.conflicts = next;
      this.setStatus({ conflicts: new Map(next) });
    }
  }

  /** Applies remote changes to the editor in one transaction outside the undo history. */
  private applyPlan(plan: MergePlan): void {
    if (!plan.ops.length && !plan.order) return;
    const { state, schema } = this.editor;
    const tr = state.tr;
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
