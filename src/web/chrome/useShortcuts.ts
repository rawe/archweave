import { useEffect } from 'react';
import { VIEW_KEYS } from '../../shared/model.ts';
import { deleteSelection } from '../state/actions.ts';
import {
  clearSelection,
  closeCode,
  getState,
  goBack,
  goForward,
  scopeOut,
  setOverlay,
  setView,
  setState,
  startNewRecord,
  undo,
} from '../state/store.ts';
import { sendCanvasCommand } from '../lib/commands.ts';
import { removeShapes } from '../diagrams/actions.ts';
import { isTypingTarget } from '../lib/dom.ts';
import { toggleTheme } from '../lib/theme.ts';

/** Global keyboard map. Overlays handle their own keys and stop propagation. */
export function useShortcuts() {
  useEffect(() => {
    // The state as it was when the key went down. A focused canvas node handles Escape itself
    // (it deselects) before the event reaches the window; Escape must not then also drill out.
    let atKeyDown = getState();
    const onKeyCapture = (e: KeyboardEvent) => {
      atKeyDown = getState();
      // Alt+arrows go Back and Forward; taken before a focused canvas node would move with them.
      if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const s = getState();
        if (isTypingTarget(e.target) || document.querySelector('[aria-modal="true"]') || (s.overlay && s.overlay !== 'activity')) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'ArrowLeft') goBack();
        else goForward();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const s = getState();
      const modal = document.querySelector('[aria-modal="true"]');
      if (mod && e.key.toLowerCase() === 'k') {
        // A page editor takes it over a selection (link); with a caret it falls through to here.
        if ((modal && s.overlay !== 'palette') || e.defaultPrevented) return;
        e.preventDefault();
        setOverlay(s.overlay === 'palette' ? null : 'palette');
        return;
      }
      if (isTypingTarget(e.target) || e.defaultPrevented) return;
      if (modal || (s.overlay && s.overlay !== 'activity')) return;

      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        void undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setOverlay('export');
        return;
      }
      if (mod && e.key === 'ArrowUp') {
        e.preventDefault();
        scopeOut();
        return;
      }
      if (e.altKey || mod) return;
      if (e.shiftKey && (e.code === 'Digit1' || e.code === 'Digit0')) {
        e.preventDefault();
        sendCanvasCommand(e.code === 'Digit1' ? 'fit' : 'zoom-reset');
        return;
      }

      switch (e.key) {
        case '1':
        case '2':
        case '3':
        case '4':
        case '5':
        case '6':
        case '7':
          if (e.shiftKey) break;
          setView(VIEW_KEYS[Number(e.key) - 1]!);
          return;
        case '+':
        case '=':
          sendCanvasCommand('zoom-in');
          return;
        case '-':
          sendCanvasCommand('zoom-out');
          return;
        case '?':
          setOverlay('help');
          return;
        case 'T':
          toggleTheme();
          return;
        case 'n':
        case 'N':
          if (s.view === 'flows' || s.view === 'docs') return;
          e.preventDefault();
          if (s.view === 'requirements') startNewRecord({ kind: 'requirement', about: s.requirementAbout });
          else if (s.view === 'decisions') startNewRecord({ kind: 'question', about: s.decisionAbout });
          else sendCanvasCommand('compose');
          return;
        case 'Enter':
          const single = s.view === 'diagrams' ? s.selectedShapeIds.length === 1 : s.view === 'map' && s.selection.elementIds.length === 1;
          if (single && isCanvasFocus(e.target)) {
            e.preventDefault();
            sendCanvasCommand('open-selected');
          }
          return;
        case 'Backspace':
        case 'Delete':
          if (s.view === 'flows' || s.view === 'docs' || s.view === 'decisions' || s.view === 'requirements') return;
          e.preventDefault();
          if (s.view === 'diagrams') removeShapes(s.selectedShapeIds);
          else void deleteSelection();
          return;
        case 'Escape': {
          if (s.overlay) return setOverlay(null);
          if (s.code) return closeCode();
          const before = atKeyDown;
          const selectedRecord = (before.view === 'decisions' && before.decisionId)
            || (before.view === 'requirements' && before.requirementId);
          if (before.selection.elementIds.length || before.selection.relationIds.length || before.selectedShapeIds.length || before.stepIndex !== null || selectedRecord)
            return clearSelection();
          if (s.view === 'map') scopeOut();
          return;
        }
        case 'ArrowRight':
        case 'ArrowLeft':
        case 'j':
        case 'k':
        case 'J':
        case 'K': {
          if (s.view !== 'flows' || !s.flowId) return;
          const flow = s.model.flows.find((f) => f.id === s.flowId);
          if (!flow?.steps.length) return;
          e.preventDefault();
          const forward = e.key === 'ArrowRight' || e.key.toLowerCase() === 'j';
          const current = s.stepIndex;
          const next = current === null ? (forward ? 0 : flow.steps.length - 1) : Math.max(0, Math.min(flow.steps.length - 1, current + (forward ? 1 : -1)));
          setState({ stepIndex: next, selection: { elementIds: [], relationIds: [] } });
          return;
        }
      }
    };
    window.addEventListener('keydown', onKeyCapture, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKeyCapture, true);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}

/** Enter on a focused button or link should click it, not drill in. */
function isCanvasFocus(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true;
  if (target === document.body) return true;
  return !!target.closest('.react-flow') && !target.closest('button, a');
}
