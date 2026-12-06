# Concept A: Pages

A document is a page of blocks that lives in the model, next to elements, flows and diagrams. The human writes in a block editor; the agent patches blocks by id. Everything goes through the one mutation path that exists, the `ChangeSet`.

## Data model (`src/shared/model.ts`)

```ts
DocBlock = {
  id: Id,                       // short, random, unique in the document ("b-k3f9x2"); never changes
  md?: string,                  // a text block: exactly one top-level Markdown block
  embed?: { item: ItemRef, view: string, caption?: string },
  sources?: ItemRef[],          // provenance: the model items this block was written from
}
Document = { id: Id, name: string, summary: string, parent?: Id, order?: number, blocks: DocBlock[] }
Model.documents: Document[]
```

- **A block is one top-level node**: a paragraph, a heading, a whole list, a quote, a code block, a table, a divider, or an embed. A list is one block; its items are addressed through the text.
- **Text is stored as Markdown per block**, not as editor JSON. The stored form is readable in Git, the agent reads and writes the same text, and export is concatenation.
- **Links are ordinary Markdown links** with an `archweave:` URI: `[the order service](archweave:element/order-service)`, `[Checkout guide](archweave:doc/checkout-guide)`, to a block `archweave:doc/checkout-guide#b-k3f9x2`.
- `parent` and `order` give the page tree. Both are optional; a document without them sits at the top, sorted by name.
- Persistence: one file per document, `.archweave/docs/<id>.json`, same rules as diagram files (canonical key order, defaults omitted, watched, reloaded on outside change, skipped with a log line when unreadable). Blocks stay in stored order.
- Integrity: `parent` must exist and not form a cycle; removing a document moves its children to its parent. A link or embed whose target is gone is kept and rendered as missing (the text is the human's), and reported by `get_document` as a lint.

## Changes

```ts
DocumentPatch = {
  id?, name?, summary?, parent?: Id | null, order?: number | null,
  markdown?: string,            // replaces the body: split into blocks; a block whose text is unchanged keeps its id
  setBlocks?:    [{ id, md?, embed?, sources?, expect? }],   // expect: the md the writer read; a mismatch rejects the change set
  insertBlocks?: [{ after?: Id | null, blocks: [{ id?, md? | embed?, sources? }] }],   // after null = at the start, omitted = at the end
  removeBlocks?: Id[],
  moveBlocks?:   [{ id, after: Id | null }],
  replaceText?:  [{ block: Id, find: string, replace: string, occurrence?: number }],
}
ChangeSet.documents?: DocumentPatch[];  ChangeSet.remove.documents?: Id[]
```

Order within one patch: `markdown`, then removals, `setBlocks`, `replaceText`, inserts, moves.

`replaceText` is the selection edit. `find` is matched against the block's Markdown. Not found: error with the block's current text. Found more than once without `occurrence`: error with the count. Nothing is ever applied to a near match.

## Editor (`src/web/docs/`)

Tiptap 3 on ProseMirror, headless, styled with the existing tokens.

- Schema: paragraph, heading 1 to 3, bullet, ordered and task list, blockquote, code block, horizontal rule, table, `embed` (atom node with a React node view rendering `EmbedFrame`), marks bold, italic, code, strike, link.
- Every top-level node carries its block id (`UniqueID`). Splitting a block gives the new half a new id; the first half keeps the old one.
- Block Markdown in and out through `@tiptap/markdown`.
- Slash menu (`/`): text styles, lists, quote, code, divider, table, "Diagram", "Flow", "Data structure", "Element", "Link to…". `@` opens the target picker and inserts a link carrying the item's name. Markdown shortcuts (`#`, `-`, `1.`, `[]`, `>`, ```` ``` ````, `---`).
- Selection bubble: bold, italic, code, link to a model item or document, "Add source" (sets `sources` on the block the selection is in).
- An embed block shows its view switcher, caption toggle and "Open original" on hover or selection. The view names come from `embedViews`.
- Block sources appear as quiet chips in the right margin; a click opens the item.

### Sync with the server

- The editor is the working copy. 400 ms after the last keystroke the changed blocks are sent as one `DocumentPatch` (set, insert, remove, move by comparing block ids with the last acknowledged state), never the whole document.
- An incoming snapshot is merged per block: a block that changed on the server and has no unsent local edit is replaced in the editor without touching the undo history or the caret elsewhere. A block with an unsent local edit keeps the human's text; that edit is sent with `expect`, and a rejection shows the conflict on the block ("Changed by the agent while you were typing: keep mine / take theirs").
- Undo inside the editor is the editor's own. The global undo is not bound while the editor has focus.

## Agent (MCP)

- `get_context` in the Docs perspective: `document` (id, name, heading outline) and `docSelection`: `{ blockId, block: <md>, text, markdown, occurrence, before, after }`. `occurrence` is which match of `markdown` in the block the human selected, counted by the browser, so the same sentence twice in one block stays unambiguous. Without a selection: the block the caret is in.
- `get_document(id)`: blocks with ids, the whole body as Markdown, `linkedFrom`, lints (missing targets).
- `get_model` lists documents; `get_element` lists the `documents` that mention it; `search` covers document text.
- `apply_changes` takes `documents`. Creating a document is `{ name, markdown }`.
- `focus_ui` takes `docId` and `blockId`.
- `export` takes `document` and returns the resolved Markdown.
- Guide topic `documents`.

The UI state is reported per browser tab on focus and on change, so the context follows the tab the human is in.

## Traceability

- Inline links and block `sources` both count as mentions. `mentions(model)` builds the index once per model revision.
- Docs: a "Linked from" footer lists documents linking here.
- Structure: the element inspector gets a "Documents" section.

## Export

- Markdown: block text joined by blank lines, embeds through `embedMarkdown`, `archweave:doc/…` links rewritten to relative `.md` paths, other `archweave:` links to plain text, optional "Sources" appendix.
- HTML / PDF / clipboard: blocks rendered to static React (Markdown through `marked` + `DOMPurify`, embeds with `static`), handed to the base helpers.

## Later

- Pinned embeds (frozen at a revision, with "update available").
- Synced blocks: a block of one document shown in another.
- Comments as notes on blocks, reusing `Note`.
- Per-block history from the journal.

## Risks

- Markdown round trip per block must be stable (parse, serialize, parse gives the same text); covered by a property test over the block kinds.
- The snapshot event carries the whole model. Large documents make it heavy; documents may need their own event when that shows.
