# Concept B: Markdown files

A document is a plain Markdown file in the data directory. ArchWeave is a very good editor and renderer for those files, not their owner: they read on GitHub, diff in a pull request, and a coding agent edits them with the file tools it already has.

## Storage

```
.archweave/
  docs/
    overview.md
    guides/
      checkout.md
  published/            optional, written by "Publish": the same tree with every reference resolved
    guides/checkout.md
    guides/assets/checkout-flow.svg
```

- **Identity is the path** relative to `docs/` (`guides/checkout.md`). Folders are the hierarchy. The title is the first `# heading`, else the file name.
- **No front matter is required.** Optional keys: `title`, `order`.
- Not part of the model, the `ChangeSet`, the journal or undo. A small `DocFiles` service on the server owns the folder: list, read, write, move, delete, watch.

## Syntax

Standard Markdown (CommonMark + GFM tables and task lists) plus one convention, the `archweave:` URI:

| Purpose | Written as | On GitHub it shows |
| --- | --- | --- |
| Embed a view | `![Checkout flow](archweave:flow/checkout?view=sequence)` alone in a paragraph | the caption as alt text |
| Link text to a model item | `[the order service](archweave:element/order-service)` | a link that goes nowhere |
| Link to another document | `[Checkout guide](guides/checkout.md#payment)` (relative path, heading anchor) | a working link |
| Block source (provenance without visible text) | `<!-- sources: element/order-service relation/checkout-calls-billing -->` on the line above the block | nothing |

Nothing in a file is ArchWeave-only syntax a Markdown tool would choke on.

## Server

- `GET /api/docs` → tree `[{ path, title, hash, mtime }]`.
- `GET /api/docs/file?path=` → `{ path, content, hash }`.
- `PUT /api/docs/file?path=` `{ content, baseHash? }` → 409 with the current content when `baseHash` is not the stored hash. Atomic write.
- `POST /api/docs/move` `{ from, to }` renames the file or folder and rewrites relative links in the other documents. `DELETE /api/docs/file?path=`.
- The folder is watched; an event `docs` `{ path, hash }` goes to browsers on every change, whoever made it.
- A reference index (path → the `archweave:` refs and document links in it) is rebuilt per changed file. It answers "which documents mention this element" and finds broken references.
- Paths are confined to `docs/` (no `..`, no absolute paths, `.md` only).

## Editor

Milkdown (ProseMirror + remark): WYSIWYG over the Markdown text, the file content is the only source of truth.

- An image node whose `src` is an `archweave:` URI renders as `EmbedFrame` with the view from `?view=`; the view switcher rewrites the URI. Other images stay images.
- A link whose `href` is an `archweave:` URI renders as a reference chip and opens the item; a relative `.md` link opens that document.
- Slash menu, block handle and selection toolbar come from Milkdown's Crepe preset, restyled with the ArchWeave tokens; entries added for the embed kinds and "Link to…".
- Saving: 600 ms after the last edit, `PUT` with `baseHash`. On 409 or on a `docs` event for the open file while it has unsaved edits: a bar "Changed on disk" with "Reload theirs" and "Keep mine"; never a silent overwrite. Without unsaved edits the editor reloads in place and keeps the caret by text position.
- **Round trip.** Opening a file must not rewrite it. The file is only written after a human edit, and the serializer is configured to keep the common styles (`-` bullets, `#` headings, fenced code). The first save of a hand-written file may still normalize it; that is one diff, once.
- A "Source" toggle shows the raw Markdown (CodeMirror) for what WYSIWYG cannot express.

## Management

The rail is a folder tree: expand, new document, new folder, rename (rewrites links), move by drag, delete. A broken-reference count sits at the bottom and lists them.

## Agent

Two doors, same files:

1. **File tools.** The agent works in the repository, `.archweave/docs/x.md` is a file. It reads and edits it like code. The watcher shows the change in the browser.
2. **MCP**, for agents without file access and for what files cannot say:
   - `get_context` in Docs: `document: { path, hash, title }` and `docSelection: { text, markdown, startLine, endLine, occurrence, before, after }`, line numbers of the saved file. The browser saves before it reports a selection, so lines match the file.
   - `list_documents`, `read_document(path)` → content, hash, resolved references, broken ones.
   - `edit_document(path, find, replace, occurrence?, baseHash?)` and `write_document(path, content, baseHash?)`. `find` must occur exactly once, or `occurrence` says which; otherwise an error with the matches and their lines.
   - `publish_documents(paths?)`.
   - `get_element` lists the documents mentioning it.

"Shorten this" is: `get_context`, then an edit of exactly that line range, by `Edit` or `edit_document`.

## Export and publish

- **Export** one document: Markdown with references resolved (embeds through `embedMarkdown`, `archweave:` links to plain text), HTML, print, clipboard, through the base helpers; HTML is rendered from the Markdown with `marked`, embeds swapped in.
- **Publish** writes the resolved tree to `.archweave/published/`, so the repository holds a copy every Markdown viewer renders completely. On demand in the prototype; on every change is a later option.

## Trade-offs

- Stable ids are weak: a path changes on rename. ArchWeave's own rename repairs links; a rename outside does not, and shows up as a broken reference.
- No block ids: addressing is by text and line. Good enough for an agent, less so for per-block history or comments.
- Concurrency is per file, not per block.
- Activity feed and undo do not cover documents unless the journal learns about files.
- WYSIWYG over Markdown limits the vocabulary to what Markdown has (no columns, no callout without a convention).

## Later

- Front matter `id` to survive outside renames.
- A configurable docs folder outside `.archweave/` (the repository's own `docs/`).
- Publish on change; a CI command `archweave publish`.
