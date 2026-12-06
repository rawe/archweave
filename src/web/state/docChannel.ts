/**
 * The store's channel for the edits of open pages. A page editor sends its typing as document patches through
 * here, follows the server's snapshots, and registers what it has not sent yet, so an undo can wait for it.
 */
import type { Document, DocumentPatch } from '../../shared/model.ts';
import { api, ApiError } from '../api.ts';
import { getState, holdUnsaved, receiveSnapshot, setState, toast, useStore } from './store.ts';

/** `refused`: the server's message; absent when the server could not be reached. */
export type SendResult = { ok: true; revision: number } | { ok: false; refused?: string };

/** What a page editor needs of the store; narrow, so the editor's sync decisions can be tested with a fake. */
export interface DocChannel {
  /** The server's latest revision and its copy of the document; undefined before the first snapshot. */
  latest(docId: string): { revision: number; doc?: Document } | undefined;
  /** Calls back on every new server snapshot; returns the function that stops it. */
  follow(listener: () => void): () => void;
  /** Sends a patch; never throws. After a failure the snapshot is fetched again before this resolves. */
  send(patch: DocumentPatch): Promise<SendResult>;
  /** Tells the human something went wrong. */
  warn(text: string, detail?: string): void;
  /** Registers edits not on the server yet; `settle` sends them and resolves whether they got there. Returns the unregister function. */
  hold(settle: () => Promise<boolean>): () => void;
}

export const docChannel: DocChannel = {
  latest(docId) {
    const server = getState().server;
    return server ? { revision: server.revision, doc: server.model.documents.find((d) => d.id === docId) } : undefined;
  },

  follow(listener) {
    let last = getState().server;
    return useStore.subscribe((s) => {
      if (s.server === last) return;
      last = s.server;
      // A store listener that throws keeps the listeners after it (the rest of the app) from hearing of the
      // snapshot, so a merge that fails in one editor must not get out of here.
      try {
        listener();
      } catch (error) {
        console.error('Page sync failed to follow the server', error);
      }
    });
  },

  async send(patch) {
    // No pending entry as `commit` makes: the editor already shows the change (it is the optimistic copy), and
    // a pending entry would apply the patch a second time.
    try {
      const result = await api.applyChanges({ documents: [patch] });
      setState({ humanChanged: true });
      return { ok: true, revision: result.revision };
    } catch (error) {
      // Usually someone else changed a block: the editor merges the truth before it decides what to send again.
      await api
        .snapshot()
        .then((s) => receiveSnapshot(s))
        .catch(() => undefined);
      return { ok: false, refused: error instanceof ApiError ? error.message : undefined };
    }
  },

  warn: (text, detail) => toast({ tone: 'error', text, detail }),

  hold: holdUnsaved,
};
