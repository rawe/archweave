// One icon per kind of content, written once: tabs, the palette, pickers, embeds, sources and links all read it here.
// Elements take the icon of their kind (`KIND_ICON`); a view takes the icon of what it holds.
import { Command, FileCode, FileText, MoveRight, Network, Shapes, Signpost, Target, Workflow, type LucideIcon } from 'lucide-react';
import type { RefType } from '../../shared/docs/refs.ts';
import type { ViewKey } from '../../shared/model.ts';
import { VIEW_LIST } from '../../shared/labels.ts';
import { KIND_ICON } from './kinds.tsx';

/** The icon of every item that is not an element. */
export const ITEM_ICON: Record<Exclude<RefType, 'element'>, LucideIcon> = {
  relation: MoveRight,
  flow: Workflow,
  diagram: Shapes,
  requirement: Target,
  decision: Signpost,
  doc: FileText,
};

/** The icon of each view: the icon of what it holds; the Architecture Map holds the whole structure. */
export const VIEW_ICON: Record<ViewKey, LucideIcon> = {
  map: Network,
  requirements: ITEM_ICON.requirement,
  decisions: ITEM_ICON.decision,
  schemas: KIND_ICON.schema,
  flows: ITEM_ICON.flow,
  diagrams: ITEM_ICON.diagram,
  docs: ITEM_ICON.doc,
};

/** The icon of a group a search lists its entries under, by the group's name. */
export const GROUP_ICON: Record<string, LucideIcon> = {
  ...Object.fromEntries(VIEW_LIST.map(({ key, name }) => [name, VIEW_ICON[key]])),
  Elements: VIEW_ICON.map,
  Relations: ITEM_ICON.relation,
  Pages: ITEM_ICON.doc,
  Files: FileCode,
  Commands: Command,
};
