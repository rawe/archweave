---
name: document-codebase
title: Document an existing codebase
prompt: Help me document this codebase in ArchWeave.
description: The human wants an existing repository analyzed, documented or modeled ("document this software", "model the architecture", "help me understand this codebase").
---
# Playbook: document an existing codebase

The goal is a model a new developer reads in ten minutes and can trust: the parts of the system, how they talk to each other, the data that crosses boundaries and a few end-to-end flows, each linked to the code that proves it. It is not an inventory. What the code already says well (every class, every helper) stays in the code; the model holds what is hard to see there: boundaries, responsibilities, connections.

Read `get_guide` with topic "modeling" before the first change; it is the reference for everything you write. Then call `get_model`. If the model already has elements, go to "When a model already exists" at the end.

## Size the job

Decide this before reading code in depth, and say it to the human. It is the budget for the first pass; they can ask for more afterwards.

| Repository | Top level | Inside | Flows | Data structures | Workers |
| --- | --- | --- | --- | --- | --- |
| Small: up to about 50 source files | 3 to 7 | components only | 2 or 3 | up to 8 | none |
| Medium: up to about 500 source files | 5 to 12 | components, modules where they help | 3 to 5 | up to 15 | 3 to 5 |
| Large: more than that, or many deployables | 8 to 12, grouped | only the areas the human picks | 3 to 6 | up to 20 | one per picked area, 5 at a time |

A first pass with more than about 60 elements has slipped to code level: merge before you add. Relations follow the same rule: about one and a half per element is readable, twice that is a dependency graph nobody reads.

## Phase 1: Survey (you alone, read only)

Read the cheapest, most reliable evidence first, about 15 to 30 tool calls:

1. README, docs, AGENTS.md or CLAUDE.md: what the product is and for whom. These are claims; where they disagree with the code, the code wins.
2. How it runs: docker-compose, Dockerfiles, deployment manifests, CI, package scripts. This gives the deployables, stores, queues and ports.
3. Dependency manifests and workspaces: the stack, and the third-party systems behind the SDKs (payment, mail, storage, LLM providers).
4. Entry points: mains, server start, route tables, CLI commands, job and event registrations.
5. The directory tree two levels deep, and which directories hold the most code.
6. Data definitions: schemas, migrations, ORM models, API specifications.

Do not read module internals yet. You are done when you can name every deployable, store and external system, the people or systems that use the product, and the directory behind each area.

## Phase 2: Agree on the skeleton (checkpoint)

1. Write the top level in one `apply_changes`: the elements (kind, name, one-sentence summary, technology, one to three code refs to the entry point or directory) and the relations between them (label, technology).
2. Show it with `focus_ui` and tell the human in a few lines: what you found, the size you chose, which areas you will go into, what you leave out.
3. Ask at most three questions the code cannot answer, for example which areas matter most, whether something that looks unused still counts, who will read this. Check `list_decisions` first. Record answers as `decided`, and what you assume without an answer as `assumed`.

Wait for the answer when the human is there; the skeleton decides what gets attention, and changing it later costs the most. If they told you to go ahead on your own, continue on recorded assumptions.

## Phase 3: Go inside, area by area

For every top-level element with real code behind it, model its inside: one component per distinct responsibility, the relations between them and to the other areas, and the data structures the area owns that others see. Most areas have 5 to 9 components; a small one has two or three, and a store or a thin worker may need none. Never invent parts to reach a number. Go one level deeper (modules) only where a component is large and a reader would get lost without it.

Code that several areas share (a library, a common package) is modeled once: inside the area that owns it, or as a top-level element of its own (kind module) when nobody does.

Evidence rule for this whole phase: model only what you have opened and seen. Every built element gets one to three code refs. When unsure, leave it out and note it for the human. An honest gap is worth more than a plausible guess.

A relation says that one part acts on another: it calls it, reads or writes it, sends it a message. Model those. A plain import of shared types or helpers is not worth a relation; when everything uses something, say so in its summary instead of drawing twenty lines to it.

Spend the data budget first on what crosses a process boundary (wire payloads, stored records, events), then on in-process types that several areas share.

### With subagents

If your client can run subagents, use one worker per area, 3 to 5 at a time; do areas with fewer than about 15 files yourself. Each worker writes exactly one subtree. You write the top level, every relation that crosses from one area into another, and the flows. That keeps one writer per part of the model: two workers who each draw their side of a connection draw it twice, and differently.

Brief every worker with the following, filled in. A worker knows nothing you do not write down.

```
You are mapping one area of a codebase into ArchWeave, an architecture model you reach through the ArchWeave MCP tools. Read get_guide (topic "modeling") first.

Area: <name> (element id `<id>`). Its code: <paths>, about <n> files.
The top level so far: <id, name and one line for each top-level element>.

Task: read this area's code and model its inside under `<id>`: one component per distinct responsibility, usually 5 to 9 (kind component), and the relations between them. <Depth: components only | modules below a component with more than about 15 files.> Add up to <n> data structures this area owns and others see (wire payloads, stored records, events). Summaries are one sentence about responsibility. Every source directory of the area ends up inside some component, or in your report as left out, with the reason.

Boundaries: create elements and relations only inside `<id>`, with ids that start with `<id>-`. Do not change, rename or remove anything else. Do not write relations to other areas: report them, and I add each one once. Data that belongs to another area or to a store: report it, do not create it.

Relations: only where one part acts on another (calls, reads, writes, publishes). No relation for a plain import of shared types or helpers.

Evidence: model only what you opened. One to three code refs per element (symbol plus the declaration line), not a whole folder when a file shows it. Fix the warnings apply_changes returns. Unsure means leave it out and report it.

Report in under 300 words: ids you created; connections to other areas (from which of your components, to what, file and line); data that crosses the area's boundary; scenarios that pass through (where they start, where they go); directories you left out; what you were unsure about; questions for the human.
```

If the workers cannot reach the ArchWeave tools, give the same brief but ask for the elements and relations as an `apply_changes` body in a file, and apply it yourself.

### Without subagents

Do the same areas one after the other, the most important first, one `apply_changes` per area.

## Phase 4: Connect and explain (you alone)

1. Go through the reports. Write each reported connection between areas once, from component to component, and remove the top-level relation it replaces (the top level still shows it, lifted). Create the data structures the workers reported for other areas, merge the ones two areas both described, and settle names and depth that differ between areas.
2. Add the flows from your budget: the main request end to end, then a background job, an agent loop or whatever else explains this system. Four to ten steps each. A step is one hand-over between two elements, not a function call. Open the code of every hop before you write it: flows are where a plausible guess slips in most easily.
3. Record what you assumed as `assumed` and what the human must answer as `open`. A choice the repository itself documents (an ADR, a design note) may be recorded as `decided` with the source in `context`; keep to the handful that explain the structure.
4. Draw one overview diagram seeded from the top level (`get_guide` topic "diagrams").
5. Write one page, "Architecture overview" (`get_guide` topic "documents"): what the system is, its parts with links, the overview diagram and the main flows as embeds, how it is run and deployed, where to start reading the code, what is not modeled. One page, not a book.

## Phase 5: Verify

1. `check_code_links` with `repair: true`: no stale links, and `builtWithoutCode` is empty or explained.
2. `find_by_code` with the source directories one or two levels down (a linked directory hides unlinked files below it, so do not stop at the top): `unmatchedPaths` shows code no element covers. Either it belongs to an element, or it is left out on purpose.
3. Try to prove the model wrong. With subagents, give a fresh one (not a worker) the outline from `get_model` and ask it to check against the code every flow step, every relation between areas, and a sample of about ten inner elements and ten inner relations, and to report what is wrong, what is unsupported, and what is missing that would mislead a reader. Without subagents, do it yourself, flows and relations first: they are wrong most often. Fix what turns up. This check finds real errors every time; do not skip it.

## Phase 6: Hand over

Tell the human what is modeled (counts per kind), what you left out on purpose, which decisions wait for them, and what a useful next step would be. Open the overview with `focus_ui`. Publish with `publish_documents` only when they ask.

## Leave out

- Classes, functions, helpers and types internal to one component; one element per file.
- Tests, build tooling, generated code and vendored dependencies, unless they are the product.
- Relations inferred from names without having seen the call.
- Configuration details, unless a config structure is something people discuss.

## When a model already exists

Do not start over. Read it (`get_model`, `list_decisions`), find drift with `check_code_links` and gaps with `find_by_code` on the top-level source directories, tell the human what is stale and what is missing, and agree which gaps to fill. Then run phases 3 to 6 for those only. Elements the human made or arranged stay as they are unless they ask.
