# Concept A: Pages

Pages is implemented on `feature/documents-pages` and specified in `docs/DESIGN.md`: section 2 (Documents, Persistence), section 3 (Store, the server-sent events with the snapshot measurement, Export), section 4 (the tools in 4.1, the `documents` guide in 4.2), 5.8 Docs perspective, 5.9 Inspector and section 7. What follows is only what is still open.

## Next step

- **Publish** every page as resolved Markdown to `<dataDir>/published/` (see [HANDOVER.md](HANDOVER.md), step 2).
- **Markdown download and HTML export hardening.** Known flaws: `archweave:` link-shaped text inside inline code and code fences is rewritten on export; the Markdown export links to `page.md#<block>` but writes no anchors for blocks.

## Pending a decision or later

- **Collections and recipes** from concept C: a candidate, pending the owner's decision on a design.
- **Server-side PDF**: later, a separate task.

## Not built

- A three-way text merge inside a block for disjoint edits; two writers in one block always meet the conflict card.
- Block ids only on top-level nodes: `UniqueID` also gives nested paragraphs ids, which are never stored.
- A property test for the block round trip; the test is example-based.
- `setBlocks.expect` on an embed compares nothing (an embed has no text), so two writers changing one embed's view or caption are last-write-wins.

## Known limits by design

- A trailing empty paragraph is not a block, so an empty paragraph moved to the end disappears.
- Tables are rewritten in the editor's padded form on their first edit.
- Hard breaks in table cells are stored as `<br>` and load correctly in the browser only; a headless Node editor has no DOM parser.

## Unverified

- Copy as rich text (and pasting into Confluence), Print, and opening the HTML export from disk.
- Two observations from prototype testing, not reproduced: a tab that stopped applying snapshots until reload (store listeners are now shielded from a failing editor merge, the likely cause), and a freshly opened background tab not reporting its caret on the first click.

## Later ideas

Pinned embeds (frozen at a revision), synced blocks, comments as notes on blocks, per-block history from the journal.
