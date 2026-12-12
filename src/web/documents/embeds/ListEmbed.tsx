import type { ReactNode } from 'react';
import { ListFilter, ListOrdered } from 'lucide-react';
import { LIST_LABEL, listRows } from '../../../shared/documents/lists.ts';
import type { DocList } from '../../../shared/model.ts';
import { useStore } from '../../state/store.ts';
import { openRef } from '../openRef.ts';
import { useStill } from './EmbedView.tsx';

export function ListEmbed({ item, static: isStatic, actions }: { item: DocList; static?: boolean; actions?: ReactNode }) {
  const model = useStore((s) => s.model);
  const still = useStill(isStatic);
  const rows = listRows(model, item);
  const requirements = item.type === 'requirements';
  const Icon = 'ids' in item ? ListOrdered : ListFilter;
  const scope = 'filter' in item ? item.filter.about : undefined;
  const missing = scope && !model.elements.some((e) => e.id === scope);
  return (
    <figure className="embed" data-ref-type={item.type}>
      <figcaption className="embed-cap">
        <Icon size={14} strokeWidth={1.6} aria-hidden />
        <span className="embed-name">{LIST_LABEL[item.type]}</span>
        {!still && <span className="embed-kind">{'ids' in item ? 'Selected entries' : 'Live filter'}</span>}
        {!still && <span className="embed-actions">{actions}</span>}
      </figcaption>
      <div className="embed-body">
        {!rows.length ? (
          <p className="embed-empty">{missing ? `The element “${scope}” no longer exists` : `No matching ${item.type}`}</p>
        ) : (
          <table className="embed-table">
            <thead>
              <tr>
                <th>{requirements ? 'Requirement' : 'Decision'}</th>
                <th>Status</th>
                <th>{requirements ? 'Applies to' : 'About'}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    {still || row.missing ? row.title : (
                      <button type="button" className="embed-record" onClick={() => openRef({ type: requirements ? 'requirement' : 'decision', id: row.id })}>
                        {row.title}
                      </button>
                    )}
                  </td>
                  <td>{row.status}</td>
                  <td className="embed-quiet">{row.about}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </figure>
  );
}
