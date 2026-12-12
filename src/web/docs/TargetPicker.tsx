import { useMemo, type ReactNode, type RefObject } from 'react';
import { FileText, MoveRight, Shapes, Workflow } from 'lucide-react';
import { describeRef, formatRef, type ItemRef, type RefType } from '../../shared/docs/refs.ts';
import { VIEWS } from '../../shared/labels.ts';
import { Picker, type PickItem } from '../chrome/Picker.tsx';
import { DECISION_STATUS_LABEL } from '../../shared/decisions.ts';
import { REQUIREMENT_STATUS_LABEL } from '../../shared/requirements.ts';
import { RequirementIcon } from '../requirements/glyph.tsx';
import { StatusIcon } from '../decisions/glyph.tsx';
import { KindIcon, RELATION_VERB } from '../lib/kinds.tsx';
import { scopePath, useIndex } from '../state/selectors.ts';
import { useStore } from '../state/store.ts';

/** An entry the caller adds to the model's items, such as its documents. Grouped under "Documents" unless it names a group. */
export interface TargetEntry {
  ref: ItemRef;
  label: string;
  detail?: string;
  icon?: ReactNode;
  group?: string;
}

const NO_EXTRA: TargetEntry[] = [];
const ICON = { size: 13, strokeWidth: 1.6, 'aria-hidden': true } as const;

/**
 * A keyboard-driven popover for choosing what a document embeds or links to: elements, schemas, flows,
 * diagrams, requirements, decisions and relations, plus the caller's `extra` entries, fuzzy filtered and grouped by type.
 * `types` narrows the choice (an embed cannot show a document, for instance).
 */
export function TargetPicker({
  anchor,
  onPick,
  onClose,
  extra = NO_EXTRA,
  types,
  elements,
  placeholder = 'Find an element, flow, diagram…',
}: {
  anchor: RefObject<HTMLElement | null>;
  onPick: (ref: ItemRef) => void;
  onClose: () => void;
  extra?: TargetEntry[];
  types?: RefType[];
  /** Only schemas, or only other elements. */
  elements?: 'schema' | 'other';
  placeholder?: string;
}) {
  const model = useStore((s) => s.model);
  const index = useIndex();
  const entries = useMemo(() => {
    const out: (PickItem & { ref: ItemRef })[] = [];
    const add = (ref: ItemRef, item: Omit<PickItem, 'id'>) => (!types || types.includes(ref.type)) && out.push({ ...item, id: formatRef(ref), ref });
    for (const schema of [false, true])
      for (const el of model.elements)
        if ((el.kind === 'schema') === schema && elements !== (schema ? 'other' : 'schema'))
          add({ type: 'element', id: el.id }, { label: el.name, detail: scopePath(el, index) || undefined, icon: <KindIcon kind={el.kind} size={13} />, group: schema ? VIEWS.schemas.name : 'Elements' });
    for (const f of model.flows) add({ type: 'flow', id: f.id }, { label: f.name, detail: f.summary || undefined, icon: <Workflow {...ICON} />, group: 'Flows' });
    for (const d of model.diagrams) add({ type: 'diagram', id: d.id }, { label: d.name, detail: d.summary || undefined, icon: <Shapes {...ICON} />, group: 'Diagrams' });
    for (const r of model.requirements) {
      const about = r.about.map((id) => index.byId.get(id)?.name ?? id).join(', ');
      add({ type: 'requirement', id: r.id }, { label: r.title, detail: [REQUIREMENT_STATUS_LABEL[r.status], about].filter(Boolean).join(' · '), icon: <RequirementIcon {...ICON} />, group: 'Requirements' });
    }
    for (const d of model.decisions) {
      const about = d.about.map((id) => index.byId.get(id)?.name ?? id).join(', ');
      add({ type: 'decision', id: d.id }, { label: d.title, detail: about ? `${DECISION_STATUS_LABEL[d.status]} · ${about}` : DECISION_STATUS_LABEL[d.status], icon: <StatusIcon status={d.status} size={13} />, group: 'Decisions' });
    }
    for (const r of model.relations) {
      const ref: ItemRef = { type: 'relation', id: r.id };
      const ends = `${index.byId.get(r.from)?.name ?? r.from} → ${index.byId.get(r.to)?.name ?? r.to}`;
      add(ref, { label: describeRef(model, ref).name, detail: r.label ? ends : RELATION_VERB[r.kind], icon: <MoveRight {...ICON} />, group: 'Relations' });
    }
    for (const e of extra) add(e.ref, { label: e.label, detail: e.detail, icon: e.icon ?? <FileText {...ICON} />, group: e.group ?? 'Documents' });
    return out;
  }, [model, index, extra, types, elements]);

  return (
    <Picker
      anchor={anchor}
      items={entries}
      limit={1000}
      placeholder={placeholder}
      onClose={onClose}
      onPick={(item) => {
        const entry = entries.find((e) => e.id === item.id);
        if (entry) onPick(entry.ref);
      }}
    />
  );
}
