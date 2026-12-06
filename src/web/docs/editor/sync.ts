/**
 * Keeps one open page and the server in step (the impure half; the decisions are in `syncPlan.ts`).
 *
 * The editor is the working copy. 400 ms after the last change the changed blocks go out as one
 * `DocumentPatch`, one patch at a time. Server snapshots are merged block by block once no patch is in flight
 * and the snapshot holds the last acknowledged one; remote changes skip the undo history and leave the caret
 * in its block. A block both sides changed becomes a conflict the human settles; a rejected patch is sent once
 * more without the blocks in conflict. Closing keeps the editor's last state and sends it after the patch in flight,
 * a text conflict still standing settled as "Keep mine".
 * The server is reached through the store's `DocChannel`, which also asks for unsent edits before an undo.
 */
import type { Editor } from '@tiptap/core';
import type { MarkdownManager } from '@tiptap/markdown';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { type Selection, TextSelection } from '@tiptap/pm/state';
import type { DocChannel, SendResult } from '../../state/docChannel.ts';
import { type Block, blockToNodes, editorBlocks, loadedForm, sameBlock } from './blocks.ts';
import { applyToBlocks, type Conflict, diffBlocks, type MergePlan, planMerge } from './syncPlan.ts';

export const FLUSH_MS = 400;

export interface SyncStatus {
  /** Blocks in conflict, by id. */
  conflicts: Map<string, Conflict>;
  /** An edit is not on the server yet. */
  unsaved: boolean;
}

export class PageSync {
  private known: Block[];
  private conflicts = new Map<string, Conflict>();
  private timer?: ReturnType<typeof setTimeout>;
  private inFlight = false;
  private again = false;
  /** The revision of the last acknowledged patch; older snapshots are not merged. */
  private ackRevision = 0;
  private failedOnce = false;
  private unsubscribe: () => void;
  private release: () => void;
  /** Waiting for the patch in flight to settle. */
  private waiters: (() => void)[] = [];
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
    private channel: DocChannel,
  ) {
    this.known = [...initial];
    this.schema = editor.schema;
    this.unsubscribe = channel.follow(() => this.onServer());
    this.release = channel.hold(() => this.settle());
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

  /**
   * Settles a conflict: keep the human's text (written over the server's on purpose) or take the server's. For a
   * block the human had deleted, "mine" deletes it again (now against the text it shows) and "theirs" keeps it.
   */
  resolve(id: string, choice: 'mine' | 'theirs'): void {
    const conflict = this.conflicts.get(id);
    if (!conflict) return;
    this.conflicts.delete(id);
    const edit = (op: MergePlan['ops'][number]) => this.applyPlan({ ops: [op], known: this.known, conflicts: new Map() });
    if (conflict.deleted) {
      if (choice === 'mine') edit({ op: 'remove', id });
    } else {
      this.known = this.known.map((b) => (b.id === id ? conflict.theirs : b));
      if (choice === 'theirs') edit({ op: 'replace', block: conflict.theirs });
    }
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
    this.keepMine();
    // Still held until the server has it, so an undo right after leaving the page waits for these edits.
    void this.settle().finally(this.release);
  }

  /**
   * Sends unsent edits now; resolves true once the server has them, false when some are still not there, which
   * includes the human's text in a block in conflict, held back until the human decides.
   */
  async settle(): Promise<boolean> {
    // A few rounds: a refused patch is sent once more, and edits made meanwhile go along.
    for (let round = 0; ; round++) {
      if (this.inFlight) await new Promise<void>((resolve) => this.waiters.push(resolve));
      if (!this.diff(this.current())) return ![...this.conflicts.values()].some((c) => !c.deleted);
      if (round === 3) return false;
      await this.flush();
    }
  }

  /**
   * On a closed page, every text conflict is settled as "Keep mine": the agent's version is in the journal and
   * Undo brings it back, while the human's unsent draft exists nowhere else. A deleted block that came back stays.
   */
  private keepMine(): void {
    const text = [...this.conflicts].filter(([, c]) => !c.deleted);
    if (!text.length) return;
    for (const [id, conflict] of text) {
      this.known = this.known.map((b) => (b.id === id ? conflict.theirs : b));
      this.conflicts.delete(id);
    }
    this.setStatus({ conflicts: new Map(this.conflicts) });
  }

  private current(): Block[] {
    return this.draft ?? editorBlocks(this.editor.state.doc, this.markdown);
  }

  /**
   * Blocks whose conflict holds them back from patches: both sides changed them. A deleted block that came back
   * is an ordinary block again (deleting it again is sent), except on a closed page, where nobody can decide.
   */
  private held(): Set<string> {
    return new Set([...this.conflicts].filter(([, c]) => !c.deleted || this.closed).map(([id]) => id));
  }

  private diff(current: readonly Block[], held = this.held()) {
    return diffBlocks(this.docId, this.known, current, held, this.form);
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.inFlight) {
      this.again = true;
      return;
    }
    const current = this.current();
    // Taken now: a conflict settled while the patch is out was not in it, whatever the conflicts are by the acknowledgement.
    const held = this.held();
    const patch = this.diff(current, held);
    if (!patch) {
      this.setStatus({ unsaved: false });
      return;
    }
    this.inFlight = true;
    let retry = false;
    const result: SendResult = await this.channel.send(patch).catch(() => ({ ok: false }));
    if (result.ok) {
      this.ackRevision = result.revision;
      this.failedOnce = false;
      // What was sent is what the server holds now (the same patch code runs on both sides); blocks not sent
      // and blocks in conflict keep what was known of them.
      const before = new Map(this.known.map((b) => [b.id, b]));
      this.known = current
        .filter((b) => !held.has(b.id) || before.has(b.id))
        .map((b) => {
          const was = before.get(b.id);
          if (!was) return b;
          if (held.has(b.id) || sameBlock(b, this.form(was))) return was;
          // Only the sources went out: the text stays as stored.
          return !b.embed && !was.embed && b.md === this.form(was).md ? { ...b, md: was.md } : b;
        });
    } else {
      if (result.refused === undefined) this.channel.warn('Could not reach the ArchWeave server.');
      else if (!this.failedOnce && !/changed since it was read|there is no block/.test(result.refused)) this.channel.warn('The page could not be saved', result.refused);
      // A refused patch usually means someone else changed a block: the channel has fetched the truth, which is
      // merged below, and the rest (without the blocks now in conflict) goes once more.
      retry = result.refused !== undefined && !this.failedOnce;
      this.failedOnce = true;
    }
    this.inFlight = false;
    this.onServer();
    if (this.again || retry) {
      this.again = false;
      if (this.closed || retry) void this.flush();
      else this.changed();
    } else if (!this.timer) this.setStatus({ unsaved: !!this.diff(this.current()) });
    // A patch sent again just above is in flight now; whoever waits, waits for that one too.
    if (!this.inFlight) for (const resolve of this.waiters.splice(0)) resolve();
  }

  private onServer(): void {
    if (this.inFlight) return;
    const server = this.channel.latest(this.docId);
    if (!server?.doc || server.revision < this.ackRevision) return;
    const plan = planMerge(this.known, server.doc.blocks, this.current(), this.form);
    // Once closed, the editor is left alone; the draft follows the server where the human did not touch it.
    if (this.closed) this.draft = applyToBlocks(this.draft!, plan, this.form);
    else this.applyPlan(plan);
    this.known = plan.known;
    // Conflicts settle themselves when both sides end up with the same text, and go when the server is back at
    // the ancestor (the other change was undone; the human's edit is an ordinary unsent one again). A deleted
    // block that came back waits for the human (or, on a closed page, stays as the server has it).
    const after = new Map(this.current().map((b) => [b.id, b]));
    const remote = new Map(server.doc.blocks.map((b) => [b.id, b]));
    const ancestor = new Map(plan.known.map((b) => [b.id, b]));
    const next = new Map(
      [...this.conflicts].filter(([id, c]) => (c.deleted ? after.has(id) || this.closed : after.has(id) && !sameBlock(remote.get(id), ancestor.get(id)))),
    );
    for (const [id, conflict] of plan.conflicts) next.set(id, conflict);
    for (const [id, c] of next) if (!c.deleted && sameBlock(after.get(id), this.form(c.theirs))) next.delete(id);
    if (next.size !== this.conflicts.size || [...next].some(([id, c]) => this.conflicts.get(id) !== c)) {
      // A text conflict gone (the agent's change undone, say) leaves the human's edit unsent: it needs a save.
      const freed = [...this.conflicts].some(([id, c]) => !c.deleted && !next.has(id));
      this.conflicts = next;
      this.setStatus({ conflicts: new Map(next) });
      if (freed) this.changed();
    }
    if (this.closed) this.keepMine();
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
        // The editor may hold the id without counting it as a block (the empty paragraph at the end): that node
        // becomes the block, so the id is not there twice.
        const at = find(op.block.id);
        if (at) tr.replaceWith(at.pos, at.pos + at.node.nodeSize, nodes(op.block));
        else {
          const anchor = op.after ? find(op.after) : undefined;
          tr.insert(anchor ? anchor.pos + anchor.node.nodeSize : 0, nodes(op.block));
        }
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
