import { useEffect, useRef, useState } from 'react';
import { Composer } from '../canvas/Composer.tsx';
import { createElement } from '../state/actions.ts';
import { focusedDataStructureId, select, useStore } from '../state/store.ts';
import { onCanvasCommand } from '../lib/commands.ts';
import { cx } from '../lib/dom.ts';
import { DataStructureRail } from './DataStructureRail.tsx';
import { DataStructureCatalog } from './DataStructureCatalog.tsx';
import { DataStructureFocus } from './DataStructureFocus.tsx';

/**
 * The Data Structures view: a catalog of every structure when nothing is selected,
 * a focus view around one structure when one is. The rail lists them all.
 */
export function DataStructuresView() {
  const railOpen = useStore((s) => s.dataRailOpen);
  const focus = useStore(focusedDataStructureId);
  const [composing, setComposing] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);

  useEffect(() => onCanvasCommand((cmd) => cmd === 'compose' && setComposing(true)), []);

  return (
    <div ref={wrapper} className={cx('data-structures-view', railOpen && 'has-rail', focus ? 'is-focus' : 'is-catalog')}>
      {focus ? <DataStructureFocus focusId={focus} /> : <DataStructureCatalog />}
      <DataStructureRail />
      {composing && (
        <div className="data-structure-composer">
          <Composer
            at={{ x: 0, y: 0 }}
            defaultKind="data"
            kinds={['data']}
            placeholder="Data structure name"
            onCancel={() => setComposing(false)}
            onCreate={(name) => {
              setComposing(false);
              void createElement({ name, kind: 'data' }).then((id) => select({ elementIds: [id] }));
            }}
          />
        </div>
      )}
    </div>
  );
}
