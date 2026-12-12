import { ReactFlowProvider } from '@xyflow/react';
import { ArchitectureMap } from './canvas/ArchitectureMap.tsx';
import { DataStructuresView } from './dataStructures/DataStructuresView.tsx';
import { FlowsView } from './flows/FlowsView.tsx';
import { DiagramsView } from './diagrams/DiagramsView.tsx';
import { DocumentsView } from './documents/DocumentsView.tsx';
import { RequirementsView } from './requirements/RequirementsView.tsx';
import { DecisionsView } from './decisions/DecisionsView.tsx';
import { Inspector } from './inspector/Inspector.tsx';
import { CodeDrawer } from './code/CodeDrawer.tsx';
import { TopBar } from './chrome/TopBar.tsx';
import { CanvasControls } from './chrome/CanvasControls.tsx';
import { Toasts } from './chrome/Toasts.tsx';
import { EmptyState } from './chrome/EmptyState.tsx';
import { Palette } from './chrome/Palette.tsx';
import { ExportDialog } from './chrome/ExportDialog.tsx';
import { HelpSheet } from './chrome/HelpSheet.tsx';
import { ConfirmHost } from './chrome/Confirm.tsx';
import { useShortcuts } from './chrome/useShortcuts.ts';
import { ViewHeading } from './chrome/ViewHeading.tsx';
import { VIEWS } from '../shared/labels.ts';
import { focusedDataStructureId, useStore } from './state/store.ts';
import { cx } from './lib/dom.ts';

export function App() {
  useShortcuts();
  const view = useStore((s) => s.view);
  const loaded = useStore((s) => s.loaded);
  const connection = useStore((s) => s.connection);
  const empty = useStore((s) => s.loaded && s.model.elements.length === 0 && s.model.flows.length === 0);
  const overlay = useStore((s) => s.overlay);
  const codeOpen = useStore((s) => !!s.code);
  const namesOnly = useStore((s) => s.namesOnly);
  const dataFocus = useStore((s) => (s.view === 'data' ? focusedDataStructureId(s) : undefined));
  const diagramOpen = useStore((s) => s.view === 'diagrams' && s.model.diagrams.some((d) => d.id === s.diagramId));

  return (
    <ReactFlowProvider>
      <div className={cx('app', `view-${view}`, codeOpen && 'has-code', namesOnly && 'names-only')}>
        <main className="stage" aria-label={VIEWS[view].name}>
          {loaded && view === 'structure' && <ArchitectureMap key="structure" />}
          {loaded && view === 'structure' && <ViewHeading view="structure" className="view-heading-float" />}
          {loaded && view === 'requirements' && <RequirementsView />}
          {loaded && view === 'decisions' && <DecisionsView />}
          {loaded && view === 'data' && <DataStructuresView />}
          {loaded && view === 'flows' && <FlowsView />}
          {loaded && view === 'diagrams' && <DiagramsView />}
          {loaded && view === 'docs' && <DocumentsView />}
          {!loaded && <div className="loading">{connection === 'offline' ? 'Waiting for the ArchWeave server…' : ''}</div>}
          {empty && view === 'structure' && <EmptyState />}
        </main>
        <TopBar />
        <CanvasControls zoomable={view === 'structure' || (view === 'data' && !!dataFocus) || diagramOpen} viewOptions={view === 'structure'} />
        <Inspector />
        <CodeDrawer />
        <Toasts />
        {connection === 'offline' && loaded && <div className="offline">Reconnecting to the server…</div>}
        {overlay === 'palette' && <Palette />}
        {overlay === 'export' && <ExportDialog />}
        {overlay === 'help' && <HelpSheet />}
        <ConfirmHost />
      </div>
    </ReactFlowProvider>
  );
}
