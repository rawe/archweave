---
name: build-from-model
title: Build what is planned
prompt: Build what is planned in ArchWeave.
description: The human wants code written from an architecture that already exists in ArchWeave ("build this", "implement the planned parts", "implement this element"), often in a fresh session.
---
# Playbook: build what is planned

The model is the specification: planned elements say what to build, their relations say what may depend on what, data structures are the contracts, flows say how it works end to end, and accepted requirements and settled decisions are binding. The goal is working code that matches it, with the model updated as the code appears, so that at the end model and code say the same thing.

Read `get_guide` with topic "modeling" first; "Link the code" and "Keep code links working" matter most here.

## Phase 1: Read the plan

1. `get_context`: the human may have selected what they want built, or left notes.
2. `get_model` with `depth: 3` and `includeData: true`: what is planned, what is built already.
3. Check `list_requirements` and `list_decisions`. Use `get_element` for inherited requirements. Test each slice against accepted constraints. Flag open questions and assumptions that affect the build.
4. `get_document` without an id lists the pages; read the overview page if there is one. It may hold the build order.
5. `get_element` for each flow: how the parts are meant to work together.
6. The repository: what exists already, and its conventions (language, layout, tests).

## Phase 2: Agree on scope and order (checkpoint)

Tell the human what you will build and in which order, in a short list, and ask the questions that block you. Each slice in the list names the elements it touches and how you will show it works.

- Scope: everything planned, the selected subtree, or one flow. When in doubt, ask.
- Order: a walking skeleton first, the thinnest slice of the main flow that runs end to end with every element on its path present in minimal form. Then one slice per further flow or capability. Inside a slice: data structures and stores, then the components that own them, then their callers.

Why this order: a slice that runs proves the boundaries early, while changing them is still cheap.

If the human is away or told you to go ahead, do not wait: take the scope they named (everything planned, when they named none), follow the build order from the overview page, and say what you chose. When they confirm assumptions in words ("fine with what you assumed"), record those `assumed` decisions as `decided`.

## Phase 3: Build slice by slice

For each slice:

1. Read the specification: `get_element` for every element in the slice. Summary and description say what it is responsible for, relations what it may call and who calls it, data structures the exact fields, `decisions` what binds it, notes what the human asked for.
2. Build it to match. One element becomes one place in the code that can be linked: a directory, a module, a class. Follow the modeled contracts exactly. Use only the dependencies the model shows.
3. Prove it: run the slice (a test, a request, a command), in whatever way the repository does this.
4. Update the model in one `apply_changes`: code refs (symbol plus declaration line) on every element the slice touched, and status `built` on the elements and relations that are now complete, meaning the code does what the model says about them. An element a slice only started stays `planned` with its code refs; that is the truthful state, and it needs no progress note. Add code refs on flow steps where they help, and resolve the notes you handled.
5. `check_code_links` with `repair: true`.
6. Tell the human in a line or two what runs now.

Do not batch the model updates to the end. After each slice the human sees in the browser what exists, and a session that stops halfway leaves a truthful model behind.

## Deviations

The plan will be wrong somewhere. What matters is that the model never silently differs from the code.

- Below the level of the model (a helper, a name inside a component, a private type): just build it.
- Visible in the model (a new element, a new dependency between components, a changed field of a contract, another technology): stop that part. Record an `open` decision about the affected elements with the options and your recommendation, add a note on the element, and continue with what is not affected. When the human is away and the choice is cheap to reverse, take it, record it as `assumed`, update the model to what you built, and say so.
- Never reshape or delete planned elements to fit what turned out easier to build.

## Working with subagents

Building is tightly coupled work; parallel workers pay off only for slices that share no files.

- Build the walking skeleton yourself: it creates the structure everyone else depends on.
- After that, independent components can go to workers. Brief each with: the element ids, "read `get_element` for these and for their data structures, they are your specification", the paths it may write, that contracts and other elements are fixed, and that it reports deviations instead of resolving them. A worker may set status and code refs on its own elements only.
- Use a fresh subagent as reviewer before you finish: give it the element ids and ask where the code and the model disagree, in both directions: something modeled that the code does not do, something the code does that the model does not show. It reports; you decide what to do with each finding, by the rules under "Deviations".

## Phase 4: Finish

1. Every element and relation in scope is `built` (elements with code refs), or still `planned` with a note saying why. Check the relations too: one that was never set to `planned` reads as built.
2. `check_code_links` reports nothing stale and no `builtWithoutCode`.
3. The main flow runs for real, end to end.
4. Documents and diagrams that describe what changed are updated (`get_element` lists both for an element). A diagram drawn while things were planned still shows them dashed and may say so in a note: clear the outlines (`outline: null`) and rewrite the note. A drawing does not follow the model's status.
5. Report: what was built, what is left, which decisions wait for the human.
