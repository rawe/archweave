---
name: plan-feature
title: Plan and build a feature
prompt: Help me plan a new feature in ArchWeave.
description: The human wants to add or change a feature in a codebase that is already modeled, and to think it through architecturally before building ("plan this feature", "how should we add X", "design this change").
---
# Playbook: plan and build a feature

The goal is a change the human has seen and agreed to before code is written: the feature as a visible difference on the existing model, then built, then merged into the model as the new truth. Describe the difference, not the whole system again.

Read `get_guide` with topic "modeling" first.

If the change adds no element, no relation between components and no field of a shared data structure, it needs no plan: say so, build it, and update the code links (`find_by_code`, `check_code_links` with `repair: true`).

## Phase 1: Locate

1. `get_context`: what the human selected is usually where the feature goes.
2. Understand the feature in one to three questions: what it does and for whom, what is out of scope, what must not change. Check `list_requirements`, `list_decisions` and `search` first. Record new constraints as requirements, `accepted` when agreed and `proposed` when uncertain.
3. Find what it touches: `search` and `get_element` in the model, `find_by_code` for the code you expect to change, then read that code.
4. Check the ground you build on: `check_code_links` with `scopeId` of the affected area. If the area is stale or not modeled, bring that area up to date first, and only that area (playbook "document-codebase", phases 3 and 5). A plan drawn on a wrong map is wrong.

## Phase 2: Design the difference

Write the change into the model so that what exists and what is planned stay distinguishable:

- The feature itself: one decision, `open`, titled as the feature ("Add coupon codes to checkout"), `about` every element it touches, the why and the scope in `context`. It is the anchor everything else hangs on, and it stays as the record of why the system changed.
- Added: new elements, relations and data structures with status `planned`. Set it on relations yourself; they do not default to it. An external system that exists already is `built`; only its use is new.
- Changed: do not rewrite a built element to its future state. Add a note to it that says what will change ("Will validate coupon codes before pricing"). For a data structure, the note names the fields to add or change. A relation has no notes: what changes on it goes into the note of the element it starts from.
- Removed: status `deprecated`, with a note.
- The main scenario of the feature as a flow, named after the feature, with "Planned" at the start of its summary.
- Link requirements to affected elements and the decisions they motivate. Record unanswered questions as `open`, unconfirmed defaults as `assumed` and settled or delegated choices as `decided`.
- One diagram for the feature, seeded from the touched elements and the planned ones (`get_guide` topic "diagrams"). Planned elements come out dashed; give the shapes of changed elements one tint, and add a note that says what dashed and the tint mean. Then the picture is the difference at a glance.

Keep the difference as small as the feature allows. A new service, store or queue needs a reason the human would accept; the default is to extend what exists.

## Phase 3: Review (checkpoint)

Open the diagram with `focus_ui` and summarize in chat: Added, Changed, Removed, open questions, and what you would build first. Change the design until the human agrees. Their approval makes the feature decision `decided`, with the agreed design in `outcome`; record it right away. An earlier decided decision that the feature overturns is superseded now, by a new one, and not before the human has agreed.

If your client can run subagents and the feature is large, a fresh one can check the design before the human sees it: give it the feature decision and the touched element ids and ask what breaks, what is missing, and what is more than the feature needs.

## Phase 4: Build

Follow playbook "build-from-model" from its phase 3, with this feature as the scope: slices, the thinnest end-to-end one first, the model updated after each. Scope and order were agreed in the review, so its phase 2 checkpoint is already done.

## Phase 5: Merge into the model

When the feature works, the model must describe the system as it now is:

1. Planned elements and relations are `built`, with code refs.
2. Every "will change" note is carried out in the model: summaries, descriptions and fields updated to the new truth, the note resolved.
3. Deprecated elements whose code is gone are removed.
4. The feature flow loses "Planned"; an older flow it replaces is updated or removed.
5. `check_code_links` with `repair: true` reports nothing stale.
6. Documents that mention the touched elements are updated (`get_element` lists them). The feature diagram stays if it still explains something, otherwise it goes. A diagram that stays is brought up to date by hand, here and wherever else these elements are drawn: dashed outlines and tints cleared, connector labels matched to the relations, notes that speak of plans rewritten. A drawing does not follow the model's status.

Report what was built, what differs from the agreed design and why, and which decisions wait for the human.
