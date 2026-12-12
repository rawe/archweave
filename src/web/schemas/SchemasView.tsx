import { useEffect, useRef, useState } from 'react';
import { Composer } from '../canvas/Composer.tsx';
import { createElement } from '../state/actions.ts';
import { focusedSchemaId, select, useStore } from '../state/store.ts';
import { onCanvasCommand } from '../lib/commands.ts';
import { cx } from '../lib/dom.ts';
import { SchemaRail } from './SchemaRail.tsx';
import { SchemaCatalog } from './SchemaCatalog.tsx';
import { SchemaFocus } from './SchemaFocus.tsx';

/**
 * The Schemas view: a catalog of every schema when nothing is selected,
 * a focus view around one schema when one is. The rail lists them all.
 */
export function SchemasView() {
  const railOpen = useStore((s) => s.schemaRailOpen);
  const focus = useStore(focusedSchemaId);
  const [composing, setComposing] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);

  useEffect(() => onCanvasCommand((cmd) => cmd === 'compose' && setComposing(true)), []);

  return (
    <div ref={wrapper} className={cx('schemas-view', railOpen && 'has-rail', focus ? 'is-focus' : 'is-catalog')}>
      {focus ? <SchemaFocus focusId={focus} /> : <SchemaCatalog />}
      <SchemaRail />
      {composing && (
        <div className="schema-composer">
          <Composer
            at={{ x: 0, y: 0 }}
            defaultKind="schema"
            kinds={['schema']}
            placeholder="Schema name"
            onCancel={() => setComposing(false)}
            onCreate={(name) => {
              setComposing(false);
              void createElement({ name, kind: 'schema' }).then((id) => select({ elementIds: [id] }));
            }}
          />
        </div>
      )}
    </div>
  );
}
