/** Connects the store to the server and to the address bar. Called once from main. */
import { LEGACY_VIEW_KEYS, type UiState, viewKeyOf } from '../../shared/model.ts';
import { api, subscribe } from '../api.ts';
import { decisionsHash, parseDecisionsAddress, recordHash, parseRecordAddress } from '../decisions/address.ts';
import { refreshStale } from './codeLinks.ts';
import { NavHistory, restorable, type NavSelection } from './navHistory.ts';
import { focusedDataStructureId, getState, handleFocusRequest, receiveSnapshot, setAgent, setState, useStore, type State } from './store.ts';

export function bootstrap(): () => void {
  const fromHash = parseHash(location.hash);
  if (fromHash) setState(fromHash);
  const nav = new NavHistory(history, location.hash);
  // A reload keeps the selection of the entry; the first snapshot drops what no longer exists.
  const saved = nav.restored;
  if (saved)
    setState({
      selection: { elementIds: saved.elementIds, relationIds: saved.relationIds, ...(saved.edgeKey ? { edgeKey: saved.edgeKey } : {}) },
      selectedShapeIds: saved.shapeIds,
      stepIndex: saved.step ?? null,
    });
  const syncNav = () => {
    const { navIndex, navMax } = getState();
    if (navIndex !== nav.index || navMax !== nav.max) setState({ navIndex: nav.index, navMax: nav.max });
  };
  syncNav();

  void api
    .snapshot()
    .then((s) => {
      if (!getState().server || getState().server!.revision <= s.revision) receiveSnapshot(s);
    })
    .catch(() => setState({ connection: 'offline' }));

  // Report what the human sees: debounced on change, at once whenever the event stream (re)connects,
  // so a restarted server knows the view without waiting for a click. The first report waits for the
  // session, which may restore the last view.
  let uiTimer: ReturnType<typeof setTimeout> | undefined;
  let lastUi = '';
  let sessionSettled = false;
  // With several tabs open, the one the human last used speaks for them: it claims the report on focus,
  // click or key, and the others stay quiet until they are used again.
  let active = true;
  const tabId = Math.random().toString(36).slice(2);
  const tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel('archweave-ui') : undefined;
  tabs?.addEventListener('message', (event: MessageEvent<{ claim?: string }>) => {
    if (event.data?.claim && event.data.claim !== tabId) active = false;
  });
  const claim = () => {
    if (active) return;
    active = true;
    tabs?.postMessage({ claim: tabId });
    if (sessionSettled) reportUi();
  };
  const reportUi = () => {
    clearTimeout(uiTimer);
    const ui = uiStateOf(getState());
    lastUi = JSON.stringify(ui);
    void api.putUi(ui).catch(() => undefined);
  };

  void api
    .session()
    .then((session) => {
      setAgent(session.agent);
      setState({ repo: session.repo ?? { name: '' } });
      if (!fromHash && session.ui) {
        const ui = session.ui;
        setState({
          view: ui.view ?? 'map',
          scopeId: ui.scopeId,
          flowId: ui.flowId,
          diagramId: ui.diagramId,
          docId: ui.docId,
          requirementId: ui.requirementId,
          requirementAbout: ui.requirementAbout,
          requirementOnly: false,
          decisionId: ui.decisionId,
          decisionAbout: ui.decisionAbout,
          decisionOnly: false,
        });
      }
    })
    .catch(() => undefined)
    .finally(() => {
      sessionSettled = true;
      reportUi();
    });

  void api
    .journal(0)
    .then((entries) => {
      const known = getState().journal;
      const merged = [...entries, ...known.filter((k) => !entries.some((e) => e.revision === k.revision && e.at === k.at))];
      merged.sort((a, b) => a.revision - b.revision);
      setState({ journal: merged, agentEverSeen: getState().agentEverSeen || merged.some((e) => e.actor === 'agent') });
    })
    .catch(() => undefined);

  tabs?.postMessage({ claim: tabId });
  const onFocus = () => {
    if (!active) claim();
    else if (sessionSettled) reportUi();
  };
  window.addEventListener('focus', onFocus);
  window.addEventListener('pointerdown', claim, true);
  window.addEventListener('keydown', claim, true);

  refreshStale();
  // Code changes in the editor, not here: look again whenever the human comes back to the page.
  const onReturn = () => document.visibilityState === 'visible' && refreshStale(150);
  window.addEventListener('focus', onReturn);
  document.addEventListener('visibilitychange', onReturn);

  const unsubscribeEvents = subscribe({
    snapshot: ({ snapshot, entry }) => {
      const previous = getState().server?.revision;
      receiveSnapshot(snapshot, entry);
      // A disk reload bumps the revision without a journal entry; links may have changed with it.
      if (entry || snapshot.revision !== previous) refreshStale();
      if (entry?.actor === 'agent') setState((s) => ({ agentEverSeen: true, agent: { ...s.agent, connected: true } }));
    },
    agent: setAgent,
    focus: handleFocusRequest,
    status: (connection) => {
      setState({ connection });
      if (connection === 'live' && sessionSettled && active) reportUi();
    },
  });

  const unsubscribeUi = useStore.subscribe((s) => {
    const ui = uiStateOf(s);
    const key = JSON.stringify(ui);
    if (key === lastUi || !active) return;
    lastUi = key;
    clearTimeout(uiTimer);
    uiTimer = setTimeout(() => void api.putUi(ui).catch(() => undefined), 150);
  });

  // Keep the view in the address bar and the selection in the history entry, so Back returns to both.
  // A new view or a deliberate jump is a new entry; a selection change within the view rewrites the current one.
  let lastHash = location.hash;
  let lastJump = getState().navToken;
  const unsubscribeHash = useStore.subscribe((s) => {
    if (!s.loaded) return;
    const hash = hashOf(s);
    const jump = s.navToken !== lastJump;
    lastJump = s.navToken;
    if (hash !== lastHash && (!parseHash(lastHash) || isLegacyHash(lastHash) || (!jump && opensFirst(lastHash, hash)))) {
      // The page was opened without a view in its address, with an address from before the views were renamed,
      // or Flows or Diagrams opened their first item by themselves: that view takes over the entry, so Back does
      // not land on a view that moves on again.
      lastHash = hash;
      nav.replace(navSelection(s), hash);
    } else if (hash !== lastHash || jump) {
      lastHash = hash;
      nav.push(hash, navSelection(s));
      syncNav();
    } else nav.replace(navSelection(s));
  });
  const onPop = (event: PopStateEvent) => {
    const entry = nav.pop(event.state, location.hash);
    const parsed = parseHash(location.hash);
    if (!parsed) return syncNav();
    const s = getState();
    const view = { ...s, ...parsed } as State;
    const kept = entry ? restorable(entry, s.model, view) : undefined;
    const patch: Partial<State> = {
      selection: { elementIds: [], relationIds: [] },
      selectedShapeIds: [],
      stepIndex: null,
      ...parsed,
      ...(kept
        ? {
            selection: { elementIds: kept.elementIds, relationIds: kept.relationIds, ...(kept.edgeKey ? { edgeKey: kept.edgeKey } : {}) },
            selectedShapeIds: kept.shapeIds,
            stepIndex: kept.stepIndex,
          }
        : {}),
      navIndex: nav.index,
      navMax: nav.max,
    };
    // A decision or element filter removed since this entry was made is dropped, and the entry's address with it.
    const goneRequirement = !!patch.requirementId && !s.model.requirements.some((r) => r.id === patch.requirementId);
    const goneScope = !!patch.requirementAbout && !s.model.elements.some((e) => e.id === patch.requirementAbout);
    if (goneRequirement) patch.requirementId = undefined;
    if (goneScope) Object.assign(patch, { requirementAbout: undefined, requirementOnly: false });
    const goneDecision = !!patch.decisionId && !s.model.decisions.some((d) => d.id === patch.decisionId);
    const goneAbout = !!patch.decisionAbout && !s.model.elements.some((e) => e.id === patch.decisionAbout);
    if (goneDecision) patch.decisionId = undefined;
    if (goneAbout) Object.assign(patch, { decisionAbout: undefined, decisionOnly: false });
    // What this sets is the entry just shown: it must not count as a new view.
    lastHash = hashOf({ ...s, ...patch } as State);
    setState(patch);
    if (goneDecision || goneAbout || goneRequirement || goneScope || isLegacyHash(location.hash)) nav.replace(navSelection(getState()), lastHash);
  };
  window.addEventListener('popstate', onPop);

  return () => {
    unsubscribeEvents();
    unsubscribeUi();
    unsubscribeHash();
    window.removeEventListener('popstate', onPop);
    window.removeEventListener('focus', onReturn);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('pointerdown', claim, true);
    window.removeEventListener('keydown', claim, true);
    tabs?.close();
    document.removeEventListener('visibilitychange', onReturn);
  };
}

function uiStateOf(s: State): UiState {
  return {
    view: s.view,
    scopeId: s.view === 'map' ? s.scopeId : undefined,
    flowId: s.view === 'flows' ? s.flowId : undefined,
    diagramId: s.view === 'diagrams' ? s.diagramId : undefined,
    docId: s.view === 'documents' ? s.docId : undefined,
    requirementId: s.view === 'requirements' ? s.requirementId : undefined,
    requirementAbout: s.view === 'requirements' ? s.requirementAbout : undefined,
    decisionId: s.view === 'decisions' ? s.decisionId : undefined,
    decisionAbout: s.view === 'decisions' ? s.decisionAbout : undefined,
    selectedElementIds: s.selection.elementIds,
    selectedRelationIds: s.selection.relationIds,
    selectedShapeIds: s.view === 'diagrams' ? s.selectedShapeIds : [],
    docSelection: s.view === 'documents' && s.docId ? s.docSelection : undefined,
  };
}

/** `to` is `from`, an empty Flows, Diagrams or Documents view, with the item that view opens on its own. */
function opensFirst(from: string, to: string): boolean {
  return /^#\/(flows|diagrams|documents)$/.test(from) && to.startsWith(`${from}/`);
}

/** An address that names a view by its key from before the rename (`#/structure`, `#/data`, `#/docs`). */
function isLegacyHash(hash: string): boolean {
  return Object.hasOwn(LEGACY_VIEW_KEYS, hash.replace(/^#\/?/, '').split(/[/?]/)[0] ?? '');
}

function navSelection(s: State): NavSelection {
  return {
    elementIds: s.selection.elementIds,
    relationIds: s.selection.relationIds,
    shapeIds: s.selectedShapeIds,
    ...(s.selection.edgeKey ? { edgeKey: s.selection.edgeKey } : {}),
    ...(s.stepIndex !== null ? { step: s.stepIndex } : {}),
  };
}

/** The address of the view the store shows: the view's key, then the item it has open. */
export function hashOf(s: State): string {
  if (s.view === 'map') return s.scopeId ? `#/map/${s.scopeId}` : '#/map';
  if (s.view === 'flows') return s.flowId ? `#/flows/${s.flowId}` : '#/flows';
  if (s.view === 'diagrams') return s.diagramId ? `#/diagrams/${s.diagramId}` : '#/diagrams';
  // A document id may be a path with slashes; encoded, it stays one segment of the address.
  if (s.view === 'documents') return s.docId ? `#/documents/${encodeURIComponent(s.docId)}` : '#/documents';
  if (s.view === 'requirements') return recordHash('requirements', s.requirementId, s.requirementAbout, s.requirementOnly);
  if (s.view === 'decisions') return decisionsHash(s);
  // The focused structure is part of the address, so Back returns to the previous focus.
  const focus = focusedDataStructureId(s);
  return focus ? `#/data-structures/${focus}` : '#/data-structures';
}

/** The view an address names, or null for an address that names none. Addresses saved before the views were renamed still open their view. */
export function parseHash(hash: string): Partial<State> | null {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const [view, id] = path.split('/') as [string, string | undefined];
  const p = viewKeyOf(view);
  if (!p) return null;
  if (p === 'requirements') {
    const record = parseRecordAddress(id, query);
    return { view: p, requirementId: record.id, requirementAbout: record.about, requirementOnly: record.only, scopeId: undefined, flowId: undefined };
  }
  return {
    view: p,
    scopeId: p === 'map' && id ? decodeURIComponent(id) : undefined,
    flowId: p === 'flows' && id ? decodeURIComponent(id) : undefined,
    ...(p === 'diagrams' ? { diagramId: id ? decodeURIComponent(id) : undefined } : {}),
    ...(p === 'documents' ? { docId: id ? decodeURIComponent(id) : undefined } : {}),
    ...(p === 'decisions' ? parseDecisionsAddress(id, query) : {}),
    ...(p === 'data-structures' ? { selection: { elementIds: id ? [decodeURIComponent(id)] : [], relationIds: [] } } : {}),
  };
}
