import { useRef, useState } from 'react';
import { ChevronDown, Link2, Plus, X } from 'lucide-react';
import type { Element } from '../../shared/model.ts';
import { Picker, type PickItem } from '../chrome/Picker.tsx';
import { Menu, Tip, type MenuItem } from '../chrome/primitives.tsx';
import { cx } from '../lib/dom.ts';
import { KindIcon } from '../lib/kinds.tsx';
import { scopePath, type ModelIndex } from '../state/selectors.ts';
import { navigateToElement } from '../state/store.ts';
import { Section, Segmented } from './fields.tsx';

function elementOption(el: Element, index: ModelIndex) {
  return { id: el.id, label: el.name, detail: scopePath(el, index) || undefined, icon: <KindIcon kind={el.kind} size={13} />, kind: el.kind };
}

/**
 * Elements by their live names; a click goes to the element where it lives. `marked` is
 * the element the list is filtered to, whose chip stands out.
 */
export function AboutChips({ about, index, onRemove, marked }: { about: string[]; index: ModelIndex; onRemove?: (id: string) => void; marked?: string }) {
  if (!about.length) return null;
  return (
    <span className="dec-about">
      {about.map((id) => {
        const el = index.byId.get(id);
        if (!el) return null;
        return (
          <span key={id} className={cx('chip', onRemove ? 'chip-schema' : 'is-small', id === marked && 'is-marked')}>
            <button type="button" className={onRemove ? 'chip-main' : 'dec-chip-main'} onClick={() => navigateToElement(id)} title="Show where it lives">
              <KindIcon kind={el.kind} size={11} />
              <span className="chip-text">{el.name}</span>
            </button>
            {onRemove && (
              <button type="button" className="chip-x" title={about.length === 1 ? 'Removing the last element makes this project-wide' : undefined} aria-label={`Remove ${el.name}`} onClick={() => onRemove(id)}>
                <X size={11} strokeWidth={2} />
              </button>
            )}
          </span>
        );
      })}
    </span>
  );
}

/** The elements it is about; none means the whole project. */
export function ElementScope({
  label,
  about,
  index,
  onAdd,
  onRemove,
}: {
  label: string;
  about: string[];
  index: ModelIndex;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const candidates = [...index.byId.values()].filter((e) => !about.includes(e.id));
  return (
    <Section
      label={label}
      action={
        candidates.length > 0 ? (
          <button ref={addRef} type="button" className="section-action" onClick={() => setPicking(true)}>
            <Plus size={13} strokeWidth={1.8} aria-hidden />
            Add
          </button>
        ) : undefined
      }
    >
      {about.length ? (
        <div className="chips">
          <AboutChips about={about} index={index} onRemove={onRemove} />
        </div>
      ) : (
        <p className="dec-insp-quiet">The whole project</p>
      )}
      {picking && (
        <Picker
          anchor={addRef}
          placeholder={`${label}…`}
          items={candidates.map((e) => elementOption(e, index))}
          onClose={() => setPicking(false)}
          onPick={(item) => onAdd(item.id)}
        />
      )}
    </Section>
  );
}

/* The same scope, descendant and text controls for record lists and document embeds. */
export function ScopeFilter({
  records, index, about, only, query, counts, onScope, onQuery,
}: {
  records: 'requirements' | 'decisions';
  index: ModelIndex;
  about?: string;
  only: boolean;
  query: string;
  counts?: { only: number; inside: number };
  onScope: (about: string | undefined, only: boolean) => void;
  onQuery: (query: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  const aboutRef = useRef<HTMLButtonElement>(null);
  const aboutEl = about ? index.byId.get(about) : undefined;
  return (
    <div className="dec-filter-row">
      <span className={cx('dec-about-filter', aboutEl && 'is-set')}>
        <Tip label={aboutEl ? 'Choose another element' : `Only ${records} about one element`}>
          <button ref={aboutRef} type="button" className="dec-about-btn" aria-haspopup="dialog" onClick={() => setPicking(true)}>
            {aboutEl ? (
              <>
                <KindIcon kind={aboutEl.kind} size={13} />
                <span title={aboutEl.name}>{aboutEl.name}</span>
              </>
            ) : (
              <>
                All elements
                <ChevronDown size={13} strokeWidth={1.7} aria-hidden />
              </>
            )}
          </button>
        </Tip>
        {aboutEl && (
          <button type="button" className="dec-about-clear" aria-label={`Show ${records} about all elements`} onClick={() => onScope(undefined, false)}>
            <X size={13} strokeWidth={1.8} aria-hidden />
          </button>
        )}
      </span>
      {aboutEl && (
        <Segmented
          label={`Which ${records} about the element`}
          className="dec-scope"
          value={only ? 'only' : 'inside'}
          onChange={(v) => onScope(about, v === 'only')}
          options={[
            { value: 'only', label: <ScopeLabel text="This element" count={counts?.only} />, tip: `Only ${records} about ${aboutEl.name} itself` },
            { value: 'inside', label: <ScopeLabel text="Including inside" count={counts?.inside} />, tip: `Also ${records} about what is inside ${aboutEl.name}` },
          ]}
        />
      )}
      <input
        className="rail-filter dec-query"
        value={query}
        placeholder={`Filter ${records}`}
        aria-label={`Filter ${records}`}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onQuery('');
            e.currentTarget.blur();
          }
        }}
      />
      {picking && (
        <Picker
          anchor={aboutRef}
          placeholder={records === 'decisions' ? 'Decisions about…' : 'Requirements for…'}
          items={[...index.byId.values()].map((e) => elementOption(e, index))}
          onClose={() => setPicking(false)}
          onPick={(item) => onScope(item.id, only)}
        />
      )}
    </div>
  );
}

function ScopeLabel({ text, count }: { text: string; count?: number }) {
  return (
    <>
      {text}
      {count !== undefined && <span className="dec-count">{count}</span>}
    </>
  );
}

/** Adding a target to a project-wide record would narrow its scope. Do that in the record's own inspector. */
export function canLinkToElement(about: readonly string[], elementId: string) {
  return about.length > 0 && !about.includes(elementId);
}

/** In an element inspector, start a new record or attach an existing one without leaving the canvas. */
export function AddToElement({
  noun, create, options, onAdd,
}: {
  noun: 'requirement' | 'decision';
  create: MenuItem[];
  options: PickItem[];
  onAdd: (id: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [picking, setPicking] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={anchor} type="button" className="section-action" aria-label={`Add ${noun}`} aria-haspopup="menu" onClick={() => setMenu(true)}>
        <Plus size={13} strokeWidth={1.8} aria-hidden />
        Add
        <ChevronDown size={12} strokeWidth={1.7} aria-hidden />
      </button>
      {menu && (
        <Menu
          anchor={anchor}
          align="end"
          onClose={() => setMenu(false)}
          items={[...create, { label: 'Link existing…', icon: Link2, disabled: !options.length, onSelect: () => setPicking(true) }]}
        />
      )}
      {picking && (
        <Picker
          anchor={anchor}
          placeholder={`Link an existing ${noun}…`}
          items={options}
          onClose={() => setPicking(false)}
          onPick={(item) => onAdd(item.id)}
        />
      )}
    </>
  );
}
