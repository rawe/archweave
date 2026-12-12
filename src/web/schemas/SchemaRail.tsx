import { useMemo } from 'react';
import { Plus } from 'lucide-react';
import { Rail } from '../chrome/Rail.tsx';
import { sendCanvasCommand } from '../lib/commands.ts';
import { cx } from '../lib/dom.ts';
import { focusedSchemaId, select, setState, useStore } from '../state/store.ts';
import { useIndex } from '../state/selectors.ts';
import { groupSchemas } from './groups.ts';

export function SchemaRail() {
  const open = useStore((s) => s.schemaRailOpen);
  const focus = useStore(focusedSchemaId);
  const unseen = useStore((s) => s.unseen);
  const filter = useStore((s) => s.schemaFilter);
  const index = useIndex();
  const groups = useMemo(() => groupSchemas(index, filter), [index, filter]);

  return (
    <Rail
      view="schemas"
      open={open}
      onToggle={() => setState((s) => ({ schemaRailOpen: !s.schemaRailOpen }))}
      label="Schemas"
      filter={filter}
      onFilter={(schemaFilter) => setState({ schemaFilter })}
      placeholder="Filter schemas"
      footer={
        <button type="button" className="rail-add" onClick={() => sendCanvasCommand('compose')}>
          <Plus size={14} strokeWidth={1.8} aria-hidden />
          New schema
        </button>
      }
    >
      {groups.map((g) => (
        <section key={g.owner || '_'} className="rail-group">
          <h3 className="rail-group-label">{g.name}</h3>
          <ul>
            {g.items.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  className={cx('rail-item', focus === d.id && 'is-active', d.status === 'planned' && 'is-planned')}
                  onClick={() => select({ elementIds: [d.id] }, { reveal: true })}
                >
                  <span className="rail-item-name">{d.name}</span>
                  {unseen[d.id] && <span className="dot-agent" aria-label="Changed by the agent" />}
                  <span className="rail-item-meta">{d.fields.length}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!groups.length && <p className="rail-empty">{filter ? 'No schema matches.' : 'No schemas yet.'}</p>}
    </Rail>
  );
}
