// One document-level keydown handler for global shortcuts.
//  - Esc closes the topmost layer (menu → sheet/dialog → card route). Fields that use Esc
//    themselves (inline editors, composers) call preventDefault, which leaves it to them. With no
//    layer open, Esc goes to the latest useEscapeFallback (the board clears its selection).
//  - Letter shortcuts ('n' = new card in Triage) only fire on the bare board: never while
//    typing, with Ctrl/Meta/Alt held, during IME composition, while dragging, or with a layer open.
//  - '/' opens Search; Shift+N opens Add ticket.
//  - Ctrl/⌘+Z undoes your last change, Ctrl/⌘+Shift+Z or Ctrl+Y redoes it (lib/undo.ts): not while
//    typing (the field's own undo wins), dragging, or with a menu or dialog open; the card view is fine.

import { useEffect, useRef } from 'react';
import { isDragging } from './dragging';
import { closeTopLayer, hasHistoryLayers, hasLayers } from './layers';
import { redo, undo } from './undo';

type Handler = () => void;
const handlers = new Map<string, Handler[]>();
const escapeHandlers: Handler[] = [];

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'));
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return;
  if (isDragging()) return;

  if (e.key === 'Escape') {
    if (closeTopLayer()) {
      e.preventDefault();
      return;
    }
    // Nothing open: Esc goes to whatever asked for it last (clearing the board's selection).
    const fallback = escapeHandlers[escapeHandlers.length - 1];
    if (fallback && !isEditableTarget(e.target)) {
      e.preventDefault();
      fallback();
    }
    return;
  }

  const undoKey = undoAction(e);
  if (undoKey) {
    if (isEditableTarget(e.target) || hasHistoryLayers()) return;
    e.preventDefault();
    void (undoKey === 'undo' ? undo() : redo());
    return;
  }

  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (isEditableTarget(e.target)) return;
  if (hasLayers()) return;

  // Shift+letter binds as the capital ('N' = Add ticket), whatever the layout reports.
  const key = e.shiftKey && /^[a-z]$/i.test(e.key) ? e.key.toUpperCase() : e.key;
  const list = handlers.get(key);
  const handler = list?.[list.length - 1];
  if (handler) {
    e.preventDefault();
    handler();
  }
}

/** Ctrl/⌘+Z → undo; Ctrl/⌘+Shift+Z or Ctrl+Y → redo. By the letter typed, or its key on layouts without Latin letters. */
function undoAction(e: KeyboardEvent): 'undo' | 'redo' | null {
  if (e.altKey || e.ctrlKey === e.metaKey) return null; // exactly one of Ctrl and ⌘
  const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code === 'KeyZ' ? 'z' : e.code === 'KeyY' ? 'y' : '';
  if (letter === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (letter === 'y' && e.ctrlKey && !e.shiftKey) return 'redo';
  return null;
}

let installed = false;

export function installGlobalKeyboard(): void {
  if (installed) return;
  installed = true;
  document.addEventListener('keydown', onKeyDown);
}

/** Esc when no menu, dialog or card is open (and focus isn't in a field), while `enabled`. */
export function useEscapeFallback(handler: Handler, enabled = true): void {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    if (!enabled) return undefined;
    const fn: Handler = () => ref.current();
    escapeHandlers.push(fn);
    return () => {
      const i = escapeHandlers.indexOf(fn);
      if (i >= 0) escapeHandlers.splice(i, 1);
    };
  }, [enabled]);
}

/** Binds a single-key shortcut (e.key value) while mounted; the latest binding wins. */
export function useShortcut(key: string, handler: Handler, enabled = true): void {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    if (!enabled) return undefined;
    const fn: Handler = () => ref.current();
    const list = handlers.get(key) ?? [];
    list.push(fn);
    handlers.set(key, list);
    return () => {
      const current = handlers.get(key);
      const i = current?.indexOf(fn) ?? -1;
      if (current && i >= 0) current.splice(i, 1);
    };
  }, [key, enabled]);
}
