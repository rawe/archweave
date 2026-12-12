/**
 * The pure half of keeping an open page and the server in step. `known` is what the editor believes the server
 * holds (the common ancestor of the human's edits and anyone else's); `current` is the editor; `server` is the
 * latest snapshot. Outgoing: the smallest patch from `known` to `current`. Incoming: a per-block merge that
 * takes the server's change wherever the human has not touched the block and flags a conflict where both did.
 * `form` gives a stored block as the editor writes it (`loadedForm`); the editor's blocks are compared with that,
 * so a block the editor merely writes differently does not count as edited.
 */
import { blockMarkdown } from '../../../shared/documents/pages.ts';
import type { DocumentPatch } from '../../../shared/model.ts';
import { type Block, sameBlock } from './blocks.ts';

/** Indices (into `items`) of a longest increasing subsequence. */
function longestIncreasing(items: number[]): Set<number> {
  const tails: number[] = [];
  const prev: number[] = new Array(items.length).fill(-1);
  for (let i = 0; i < items.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (items[tails[mid]!]! < items[i]!) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  }
  const out = new Set<number>();
  for (let i = tails.at(-1) ?? -1; i >= 0; i = prev[i]!) out.add(i);
  return out;
}

const content = (b: Block) => ({ ...(b.embed ? { embed: b.embed } : { md: b.md ?? '' }), sources: b.sources ?? [] });
const sameText = (a: Block, b: Block) => (a.md ?? '') === (b.md ?? '') && JSON.stringify(a.embed ?? null) === JSON.stringify(b.embed ?? null);
const sameSources = (a: Block, b: Block) => JSON.stringify(a.sources ?? []) === JSON.stringify(b.sources ?? []);

export type BlockForm = (block: Block) => Block;
const asStored: BlockForm = (block) => block;

/**
 * The patch that turns `known` into `current`, or undefined when they agree. Blocks in `hold` (in conflict)
 * are left as they are on the server. A changed block sends only what changed (its text or its sources), and a
 * changed text or a removal carries `expect`, the stored text it replaces or removes (a removed embed: its embed
 * line), so an edit never overwrites or deletes a change the editor has not seen.
 */
export function diffBlocks(id: string, known: readonly Block[], current: readonly Block[], hold: ReadonlySet<string> = new Set(), form: BlockForm = asStored): DocumentPatch | undefined {
  const before = new Map(known.map((b) => [b.id, b]));
  const now = new Map(current.map((b) => [b.id, b]));
  // An empty page shows one empty paragraph; that is not a block yet.
  if (!known.length && current.length === 1 && !current[0]!.embed && !current[0]!.md?.trim() && !current[0]!.sources?.length) return undefined;

  const removeBlocks = known.filter((b) => !now.has(b.id) && !hold.has(b.id)).map((b) => ({ id: b.id, expect: blockMarkdown(b) }));
  const setBlocks: NonNullable<DocumentPatch['setBlocks']> = [];
  for (const block of current) {
    const was = before.get(block.id);
    if (!was || hold.has(block.id)) continue;
    const loaded = form(was);
    const entry: (typeof setBlocks)[number] = { id: block.id };
    if (!sameText(block, loaded)) Object.assign(entry, block.embed ? { embed: block.embed } : { md: block.md ?? '' }, { expect: was.md ?? '' });
    if (!sameSources(block, loaded)) entry.sources = block.sources ?? [];
    if (Object.keys(entry).length > 1) setBlocks.push(entry);
  }

  // Order: blocks on both sides keep their place when they are in a longest run in known order; the rest move.
  const kept = known.filter((b) => now.has(b.id) || hold.has(b.id));
  const keptIndex = new Map(kept.map((b, i) => [b.id, i]));
  const common = current.filter((b) => keptIndex.has(b.id));
  const steady = longestIncreasing(common.map((b) => keptIndex.get(b.id)!));
  const moving = new Set(common.filter((_, i) => !steady.has(i)).map((b) => b.id));

  const insertBlocks: NonNullable<DocumentPatch['insertBlocks']> = [];
  const moveBlocks: NonNullable<DocumentPatch['moveBlocks']> = [];
  let previous: string | null = null;
  for (const block of current) {
    if (!before.has(block.id)) {
      const last = insertBlocks.at(-1);
      const entry = { id: block.id, ...content(block) } as { id: string; md?: string; embed?: Block['embed']; sources?: Block['sources'] };
      if (!entry.sources?.length) delete entry.sources;
      if (last && last.blocks.at(-1)?.id === previous) last.blocks.push(entry);
      else insertBlocks.push({ after: previous, blocks: [entry] });
      // Placed behind a block that moves, it has to follow it.
      if (moving.size) moveBlocks.push({ id: block.id, after: previous });
    } else if (moving.has(block.id)) moveBlocks.push({ id: block.id, after: previous });
    previous = block.id;
  }

  const patch: DocumentPatch = { id };
  if (removeBlocks.length) patch.removeBlocks = removeBlocks;
  if (setBlocks.length) patch.setBlocks = setBlocks;
  if (insertBlocks.length) patch.insertBlocks = insertBlocks;
  if (moveBlocks.length) patch.moveBlocks = moveBlocks;
  return Object.keys(patch).length > 1 ? patch : undefined;
}

export type EditorOp = { op: 'replace'; block: Block } | { op: 'insert'; after: string | null; block: Block } | { op: 'remove'; id: string };

export interface Conflict {
  /** The server's version of the block. */
  theirs: Block;
  /** The human had deleted the block; it is back in the editor with the server's text until the human decides. */
  deleted?: boolean;
}

export interface MergePlan {
  /** What to do to the editor, in order. */
  ops: EditorOp[];
  /** The order the editor's blocks should end up in, when the server moved blocks the human did not; else undefined. */
  order?: string[];
  /** The new `known`: the server, except for blocks in conflict, which keep the ancestor. */
  known: Block[];
  /** Blocks changed on the server while the human has unsent edits in them, or deleted them. */
  conflicts: Map<string, Conflict>;
}

/**
 * Merges a server snapshot into the editor block by block. A block the human has not touched since `known`
 * takes the server's version; one the human has touched keeps the human's text, and when the server changed it
 * as well it becomes a conflict. A block the human deleted while the server changed its text comes back with
 * the server's text, as a conflict. A block the server removed goes, unless the human edited it.
 */
export function planMerge(known: readonly Block[], server: readonly Block[], current: readonly Block[], form: BlockForm = asStored): MergePlan {
  const before = new Map(known.map((b) => [b.id, b]));
  const now = new Map(current.map((b) => [b.id, b]));
  const remote = new Map(server.map((b) => [b.id, b]));
  const ops: EditorOp[] = [];
  const conflicts = new Map<string, Conflict>();
  const nextKnown: Block[] = [];

  let previous: string | null = null;
  for (const block of server) {
    const ancestor = before.get(block.id);
    const mine = now.get(block.id);
    let shown = !!mine;
    if (!ancestor) {
      // New on the server; when the editor holds the same id it is the editor's own block, already sent.
      if (!mine) ops.push({ op: 'insert', after: previous, block });
      shown = true;
      nextKnown.push(block);
    } else if (sameBlock(block, ancestor)) {
      nextKnown.push(block);
    } else if (!mine) {
      // The human removed it locally; the removal is still to be sent, unless the server's text changed: then
      // the human deleted something they have not read, so it comes back for them to decide.
      if (!sameText(block, ancestor)) {
        ops.push({ op: 'insert', after: previous, block });
        conflicts.set(block.id, { theirs: block, deleted: true });
        shown = true;
      }
      nextKnown.push(block);
    } else if (sameBlock(mine, form(ancestor))) {
      ops.push({ op: 'replace', block });
      nextKnown.push(block);
    } else if (sameBlock(mine, form(block))) {
      nextKnown.push(block);
    } else {
      conflicts.set(block.id, { theirs: block });
      nextKnown.push(ancestor);
    }
    if (shown) previous = block.id;
  }
  for (const ancestor of known) {
    if (remote.has(ancestor.id)) continue;
    const mine = now.get(ancestor.id);
    if (mine && sameBlock(mine, form(ancestor))) ops.push({ op: 'remove', id: ancestor.id });
  }

  // Server moves apply when the human has not reordered: the editor's order of shared blocks is still known's.
  const shared = (list: readonly Block[]) => list.filter((b) => before.has(b.id) && remote.has(b.id) && now.has(b.id)).map((b) => b.id);
  const knownOrder = shared(known).join(' ');
  const serverOrder = shared(server).join(' ');
  let order: string[] | undefined;
  if (knownOrder !== serverOrder && shared(current).join(' ') === knownOrder) {
    const removed = new Set(ops.flatMap((o) => (o.op === 'remove' ? [o.id] : [])));
    const serverIds = server.map((b) => b.id);
    const localOnly = current.filter((b) => !remote.has(b.id) && !removed.has(b.id));
    // Local-only blocks (not sent yet) stay behind the block they follow in the editor.
    order = [...serverIds];
    for (const block of localOnly) {
      const at = current.findIndex((b) => b.id === block.id);
      const anchor = current.slice(0, at).reverse().find((b) => order!.includes(b.id));
      order.splice(anchor ? order.indexOf(anchor.id) + 1 : 0, 0, block.id);
    }
  }
  return { ops, order, known: nextKnown, conflicts };
}

/** The plan applied to a list of blocks as `PageSync` applies it to the editor; for a closed page, whose draft has no editor. */
export function applyToBlocks(blocks: readonly Block[], plan: MergePlan, form: BlockForm = asStored): Block[] {
  let out = [...blocks];
  for (const op of plan.ops) {
    if (op.op === 'remove') out = out.filter((b) => b.id !== op.id);
    else if (op.op === 'replace') out = out.map((b) => (b.id === op.block.id ? form(op.block) : b));
    else out.splice(op.after ? out.findIndex((b) => b.id === op.after) + 1 : 0, 0, form(op.block));
  }
  if (!plan.order) return out;
  const rank = new Map(plan.order.map((id, i) => [id, i]));
  return out.sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size));
}
