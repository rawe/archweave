import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { LIST_LABEL, listRows, RECORD_STATUS_LABEL } from '../../../shared/docs/lists.ts';
import { DECISION_STATUSES, REQUIREMENT_STATUSES, type DocList } from '../../../shared/model.ts';
import { ScopeFilter } from '../../inspector/ElementScope.tsx';
import { Segmented } from '../../inspector/fields.tsx';
import { cx } from '../../lib/dom.ts';
import { useIndex } from '../../state/selectors.ts';
import { useStore } from '../../state/store.ts';

/** The same picker inserts and edits both kinds of list. In selection mode the filters only help find entries. */
export function ListDialog({ type, initial, onSave, onClose }: {
  type: DocList['type'];
  initial?: DocList;
  onSave: (item: DocList) => void;
  onClose: () => void;
}) {
  const model = useStore((s) => s.model);
  const index = useIndex();
  const dialog = useRef<HTMLDivElement>(null);
  const saved = initial && 'filter' in initial ? initial.filter : undefined;
  const [mode, setMode] = useState<'selection' | 'live'>(saved ? 'live' : 'selection');
  const [ids, setIds] = useState(initial && 'ids' in initial ? initial.ids : []);
  const [about, setAbout] = useState(saved?.about);
  const [only, setOnly] = useState(saved?.only ?? false);
  const [query, setQuery] = useState(saved?.query ?? '');
  const options = type === 'requirements' ? REQUIREMENT_STATUSES : DECISION_STATUSES;
  const [statuses, setStatuses] = useState<readonly string[]>(saved?.statuses ?? options);
  const live = mode === 'live';
  const scope = { ...(about && { about, ...(only && { only }) }), ...(query && { query }) };
  const filter: DocList = type === 'requirements'
    ? { type, filter: { ...scope, statuses: REQUIREMENT_STATUSES.filter((s) => statuses.includes(s)) } }
    : { type, filter: { ...scope, statuses: DECISION_STATUSES.filter((s) => statuses.includes(s)) } };
  const rows = listRows(model, filter);
  const selected = ids.length ? listRows(model, { type, ids }) : [];
  const remove = (id: string) => setIds(ids.filter((i) => i !== id));

  useEffect(() => {
    dialog.current?.querySelector<HTMLInputElement>('.filter-field input')?.focus();
  }, []);

  return createPortal(
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialog}
        className="dialog doc-list-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="list-dialog-title"
        onKeyDownCapture={(e) => {
          if (e.key === 'Escape' && e.currentTarget.contains(e.target as Node)) {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <div className="dec-filter-row">
          <h2 className="dialog-title" id="list-dialog-title">{LIST_LABEL[type]} list</h2>
          <Segmented
            label="Include"
            value={mode}
            options={[{ value: 'selection', label: 'Selected entries' }, { value: 'live', label: 'Live filter' }]}
            onChange={setMode}
          />
        </div>
        <p className="muted">{live ? 'Includes all matches, including future ones.' : 'Entries stay in the order you select them. Their contents update automatically.'}</p>
        <ScopeFilter
          records={type}
          index={index}
          about={about}
          only={only}
          query={query}
          onScope={(id, exact) => { setAbout(id); setOnly(exact); }}
          onQuery={setQuery}
        />
        {about && !index.byId.has(about) && (
          <button type="button" className="section-action" onClick={() => setAbout(undefined)}>Clear missing element “{about}”</button>
        )}
        <div className="dec-chips">
          {options.map((status) => {
            const on = statuses.includes(status);
            return (
              <button
                key={status}
                type="button"
                aria-pressed={on}
                className={cx('dec-chip', on && 'is-on')}
                onClick={() => setStatuses(on ? statuses.filter((s) => s !== status) : [...statuses, status])}
              >
                {RECORD_STATUS_LABEL[status]}
              </button>
            );
          })}
        </div>
        {!live && selected.length > 0 && (
          <div className="doc-list-selected">
            {selected.map((r, n) => (
              <button key={r.id} type="button" className="chip" title={r.title} aria-label={`Remove ${r.title}`} onClick={() => remove(r.id)}>
                <span className="chip-text">{n + 1}. {r.missing && 'Missing · '}{r.title}</span>
                <X size={12} aria-hidden />
              </button>
            ))}
          </div>
        )}
        <div className="doc-list-preview">
          {rows.map((r) => {
            const Entry = live ? 'div' : 'label';
            return (
              <Entry key={r.id} className="doc-list-row">
                {!live && <input type="checkbox" checked={ids.includes(r.id)} onChange={(e) => e.target.checked ? setIds([...ids, r.id]) : remove(r.id)} />}
                <span>{r.title}<small>{r.about}</small></span>
                <span className="muted">{r.status}</span>
              </Entry>
            );
          })}
          {!rows.length && <p className="embed-empty">No matching {type}</p>}
        </div>
        <div className="dialog-actions">
          <span className="muted" role="status">{live ? `${rows.length} matching` : `${ids.length} selected`}</span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={live ? !statuses.length : !ids.length} onClick={() => onSave(live ? filter : { type, ids })}>
            {initial ? 'Save list' : 'Insert list'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
