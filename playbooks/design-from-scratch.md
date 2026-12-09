---
name: design-from-scratch
title: Design a new system
prompt: Help me design a new system in ArchWeave.
description: The human wants to design something new that has no code yet ("design a new system", "plan the architecture for an idea", "start from scratch").
---
# Playbook: design a new system

The goal is an architecture the human understands and agrees with, stored in ArchWeave as planned elements, with the reasons recorded as decisions, and clear enough that a fresh session can build it (playbook "build-from-model"). You lead the conversation; the human decides.

Read `get_guide` with topic "modeling" before the first change. Do not write code in this playbook unless the human asks for it.

## Phase 1: Understand

Interview the human until you could sketch the top level. Ask one question at a time, or up to three that belong together; offer choices with the one you recommend first, so a short answer is enough. If they brought a specification or notes, read those first and ask only about the gaps. Usually five to ten questions, in this order:

1. What it does and for whom: the people and systems that use it, and the three to five things they must be able to do.
2. What is explicitly out of scope.
3. The two or three qualities that matter most, as a concrete scenario each ("search answers within 200 ms on a million items", "a second developer can run it locally in five minutes"). These decide the design; "scalable" and "secure" do not.
4. Constraints: stack, hosting, existing systems to integrate, team size and skills, deadline.
5. Data: what is stored, how much, how sensitive.

Record every answer at once as a `decided` decision (project-wide, or about an element once it exists). When the human does not know or does not care, propose a default and record it as `assumed`. Check `list_decisions` before asking: a question that is already answered is not asked again.

If the human runs out of time or tells you to decide the rest, keep going alone: make each remaining choice the simplest way that fits what they said, record it as `assumed`, and list the assumptions when you hand over. An `assumed` decision does not block building; an `open` one does.

## Phase 2: Sketch the top level (checkpoint)

1. Propose one design, and name the main alternative and why you did not choose it. Start with the simplest thing that meets the quality scenarios: a new system rarely needs more than one deployable and one store. Every further service, queue or store must be justified by a quality scenario or a constraint, and that justification goes into its `description`.
2. Write it as one `apply_changes`: actors, external systems, apps or services, stores, and the relations with label and technology. At most about eight elements. Everything that has to be built gets status `planned`, elements and relations alike; set it on relations yourself, they do not default to it.
3. Show it with `focus_ui` and talk it through. Change it until the human agrees. Record what was settled as decisions.

## Phase 3: Walk the scenarios

Take each thing the users must be able to do, and each quality scenario, and walk it through the top level step by step, in your head or in chat. This is the test of the design: a step with no element to carry it means something is missing; an element no scenario touches is probably not needed; a quality scenario nothing in the design answers is a risk to raise now.

Fix the model where a walk does not work, and tell the human what changed and why. The walks become flows in the next phase, once the components they pass through exist.

## Phase 4: Detail what gets built first

Go one level in, only as far as building needs:

- Components inside each app or service, one per distinct responsibility, each with a one-sentence summary. A small program has three or four; more than nine means the level is too fine.
- Relations between the components that really talk to each other. Replace a top-level relation by the component-level ones that carry it; the top level still shows them, lifted, so the picture the human agreed to stays.
- The data structures that cross boundaries, with their fields: API payloads, stored records, events. These are the contracts the build will follow, so be exact here.
- Technology on elements and relations where it is decided.
- Three to five of the walks from phase 3 as flows, between the components that take part.

Leave the inside of a component to whoever builds it. A design that fixes every class is slower to write, slower to read, and wrong by the second day of building.

## Phase 5: Close the open points (checkpoint)

1. Go through the `open` and `assumed` decisions with the human (`list_decisions`); they confirm, change or drop each. Nothing that blocks the first thing to be built may stay open.
2. For each quality scenario, say in one or two sentences how the design meets it, in the `description` of the element that carries it.
3. If your client can run subagents, a fresh one is a useful critic here: give it the `export` (markdown) and the goals, and ask for risks, missing parts and anything more complicated than the goals require. Weigh what comes back, and take real findings to the human.

## Phase 6: Hand over

1. Draw one overview diagram seeded from the top level (`get_guide` topic "diagrams").
2. Write one page, "Architecture overview" (`get_guide` topic "documents"): goals and scope, the parts with links, the diagram and the main flows as embeds, the important decisions with links, and a build order. Keep what is built and what is not out of the prose and out of diagram notes; the status on the elements says that and stays true.
3. The build order starts with a walking skeleton: the thinnest slice of the main flow that runs end to end, touching every element on its path. Then one slice per further flow.
4. Tell the human it is ready, and that the next step is a fresh session with "Build what is planned in ArchWeave".

## When to stop designing

Stop when every user goal walks through the model, every quality scenario has an answer, and no open decision blocks the first slice. More design after that point is guessing; the build will teach the rest.
