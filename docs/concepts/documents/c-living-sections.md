# Concept C: Living sections

A document is an outline of sections, and most sections are bound to something in the model. The document does not describe the order service a second time; it *shows* the order service: its name, summary, description and the views chosen for it. Text about a model item is written once, on the item. Free prose connects the sections.

This is documentation that cannot drift, at the price of freedom of form.

## Data model (`src/shared/model.ts`)

```ts
Section =
  | { id: Id, kind: 'prose', md: string, sources?: ItemRef[] }
  | { id: Id, kind: 'item', item: ItemRef, level: 1 | 2 | 3,
      show: { heading: boolean, summary: boolean, description: boolean, views: string[] },
      note?: string }                       // prose that belongs to this document only, shown under the item's own text
  | { id: Id, kind: 'collection', level: 1 | 2 | 3, title?: string,
      query: { of: 'elements' | 'data' | 'flows' | 'diagrams', inside?: Id, kinds?: ElementKind[], tag?: string },
      each: { heading: boolean, summary: boolean, description: boolean, views: string[] } }
Document = { id: Id, name: string, summary: string, sections: Section[] }
Model.documents: Document[]
```

- **`item`** renders the bound item: heading = its live name, then summary, description (Markdown), then each chosen view from `embedViews`.
- **`collection`** repeats that for every match, in model order. A new service inside the scope appears in the document by itself.
- **`prose`** is free Markdown: introductions, decisions, transitions.
- Persistence, canonical form and watching as for diagrams: `.archweave/docs/<id>.json`.
- Integrity: a section whose item is gone stays and renders as missing; `inside` must name an element.

## Changes

```ts
DocumentPatch = { id?, name?, summary?, sections?: Section[],          // full list
                  setSections?: Section-patch[], insertSections?: [{ after?: Id | null, sections }], removeSections?: Id[], moveSections?: [{ id, after }] }
ChangeSet.documents?: DocumentPatch[];  ChangeSet.remove.documents?: Id[]
```

Editing bound text is not a document change at all: it is the ordinary element, flow or diagram patch (`summary`, `description`, `name`). To make selection edits exact, text fields get a generic helper:

```ts
replaceText?: [{ field: 'summary' | 'description' | 'md' | 'note', find, replace, occurrence? }]   // on ElementPatch, and per section in setSections
```

with the same rule as everywhere: no exact match, no change, and the error carries the current text.

## Editor

- The page is the rendered document. Every section has a quiet left gutter: a link glyph on bound sections (hover names the source, click opens it), a drag handle, a menu (what to show, level, remove).
- **Bound text is edited in place** and saved to the model item. The first time in a session, a one-line hint says so ("This text belongs to Order service and changes everywhere it is shown").
- Prose sections and descriptions use one small rich-text field (Tiptap 3 with `@tiptap/markdown`, the same Markdown shortcuts everywhere).
- Between sections a "+" inserts: prose, an item (target picker), a collection (a small query form with a live count), or a view of an item.
- An outline panel in the rail lists the sections of the open document for jumping and reordering.

## Management: documents grow out of the model

- **Recipes** create a whole document from a starting point:
  - *System overview*: the top-level scope with its children as cards and the main flows.
  - *Service dossier* for one element: the item, its children, relations in and out, the flows that touch it, the data it owns.
  - *Data dictionary*: a collection of data structures with field tables, for one scope or the whole model.
  - *Flow walkthrough*: one flow as sequence and steps, with the elements it passes as cards.
  A recipe only writes sections; the result is an ordinary document the human reshapes.
- **From the structure**: the element inspector gets "Document this" (runs the dossier recipe) and lists the documents the element appears in.
- The rail lists documents by name; no hierarchy in the prototype.

## Agent (MCP)

- `get_document(id)` returns the section list and the resolved Markdown the human reads.
- Composing a document is one `apply_changes` with `sections`; a guide topic `documents` lists the recipes as examples.
- Improving the text of a bound section is changing the element, which the agent already knows how to do.
- `get_context` in Docs: `document` (outline) and `docSelection: { sectionId, field, item?, text, occurrence, before, after }`. `field` and `item` say where the selected text lives, so "shorten this" goes to the right place: the element's `description`, or the section's `md`.
- `get_element` lists the documents that show it.

## Traceability

It is structural: a bound section's source is the section. For prose, `sources` and inline `archweave:` links work as in the other concepts.

## Export

The resolved document: bound sections become headings, text and the rendered views. Markdown through `embedMarkdown`, HTML / PDF / clipboard through the base helpers. An option adds a "Sources" appendix with ids and code references of the shown items.

## Trade-offs

- One text, many contexts. A description that serves the inspector and three documents has to be written for all of them; `note` gives a document-only addition, not a replacement.
- Documents can look generated. Prose sections and the choice of what to show are the tools against that.
- Element descriptions gain weight: they become published text. That is a feature when the model is the documentation, a burden when it is a scratchpad.
- Free-form layouts (a table with prose in cells, a paragraph between two items of a collection) are outside the concept.

## Later

- Overrides per section (show a shortened description in this document only) if `note` is not enough.
- Collections over relations, sorted and grouped.
- Recipes as editable templates stored in the data directory.
