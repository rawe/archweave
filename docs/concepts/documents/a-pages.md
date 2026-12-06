# Concept A: Pages

Pages is implemented on `feature/documents-pages` and specified in `docs/DESIGN.md`: section 2 (Documents, Persistence), section 3 (Store, the server-sent events with the snapshot measurement, Export), section 4 (the tools in 4.1, the `documents` guide in 4.2), 5.8 Docs perspective, 5.9 Inspector and section 7. What follows is only what is still open.

## Pending a decision or later

- **Collections and recipes** from concept C: a candidate, pending the owner's decision on a design.
- **Server-side PDF**: later, a separate task.

## Not built

- A three-way text merge inside a block for disjoint edits; two writers in one block always meet the conflict card.
- Block ids only on top-level nodes: `UniqueID` also gives nested paragraphs ids, which are never stored.
- A property test for the block round trip; the test is example-based.
- Mentions (`linkRefs` in `shared/docs/pages.ts`, feeding "Linked from" and the inspector's Documents) still find links with a regular expression, so link-shaped text in code counts; the exports find them with marked's lexer.
- `setBlocks.expect` on an embed compares nothing (an embed has no text), so two writers changing one embed's view or caption are last-write-wins.

## Known limits by design

- A trailing empty paragraph is not a block, so an empty paragraph moved to the end disappears.
- Tables are rewritten in the editor's padded form on their first edit.
- Hard breaks in table cells are stored as `<br>` and load correctly in the browser only; a headless Node editor has no DOM parser.
- "Publish this page" writes that page only: its links to pages that were never published lead nowhere until "Publish all pages".
- An image with a web address written into a text block stays one in the HTML export, which then loads it; ArchWeave's own content (diagrams, fonts, styles) is inline.

## Unverified

- Copy as rich text (and pasting into Confluence), and Print through the browser's dialog. The HTML export was opened from disk in headless Chrome (screen, and print rules applied as screen rules), not by a person.
- Published Markdown in GitHub's own viewer: the block anchors (`<a id>`) and the SVG files with an embedded font are standard, but were not looked at on GitHub.
- Two observations from prototype testing, not reproduced: a tab that stopped applying snapshots until reload (store listeners are now shielded from a failing editor merge, the likely cause), and a freshly opened background tab not reporting its caret on the first click.

## Later ideas

Pinned embeds (frozen at a revision), synced blocks, comments as notes on blocks, per-block history from the journal.
