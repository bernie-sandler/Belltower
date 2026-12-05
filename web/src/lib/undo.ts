// Undo / redo of your own recent changes, per tab: Ctrl/⌘+Z, Ctrl/⌘+Shift+Z or Ctrl+Y.
//
// The mutation hooks in api/ record an entry when a change they made succeeds: a create (undo
// deletes it, redo brings it back out of Trash), an edit (the changed fields' old values), a
// move, a delete, an archive or a restore. Undo and redo replay through the same mutation options
// with recording off (see `runMutation`), so the cache and the board-order queue behave as for
// any other change. The stack lives in memory: a reload starts empty.

import { MutationObserver, type MutationObserverOptions, type QueryClient } from '@tanstack/react-query';
import { toast } from './toast';

export interface UndoEntry {
  /** What was done, for "Undid: …": "moved “Fix NAS” to In Progress". */
  label: string;
  undo: () => Promise<unknown>;
  redo: () => Promise<unknown>;
}

/** Thrown by an entry that can't be replayed any more (the card changed since). Its message is shown. */
export class CannotUndo extends Error {}

const LIMIT = 20;
let past: UndoEntry[] = [];
let future: UndoEntry[] = [];
let busy = false;

/** Adds a change to the stack; a new change drops whatever could be redone. */
export function recordUndo(entry: UndoEntry): void {
  past.push(entry);
  if (past.length > LIMIT) past.shift();
  future = [];
}

/** Runs a mutation outside React (no hook needed, nothing to unmount), with the given options. */
export function runMutation<TData, TVars, TContext>(
  qc: QueryClient,
  options: MutationObserverOptions<TData, Error, TVars, TContext>,
  vars: TVars,
): Promise<TData> {
  const observer = new MutationObserver(qc, options);
  // reset() lets go of the finished mutation, so the cache can garbage-collect it.
  return observer.mutate(vars).finally(() => observer.reset());
}

async function step(from: UndoEntry[], to: UndoEntry[], run: (e: UndoEntry) => Promise<unknown>, verb: 'Undid' | 'Redid'): Promise<void> {
  if (busy) return;
  const entry = from.pop();
  if (!entry) {
    toast(verb === 'Undid' ? 'Nothing to undo' : 'Nothing to redo', { kind: 'info', durationMs: 1500 });
    return;
  }
  busy = true;
  try {
    await run(entry);
    to.push(entry);
    toast(`${verb}: ${entry.label}`, { kind: 'success', durationMs: 2500 });
  } catch (err) {
    // The entry is dropped. A failed request was already toasted by its mutation.
    if (err instanceof CannotUndo) toast(err.message, { kind: 'warning' });
  } finally {
    busy = false;
  }
}

export function undo(): Promise<void> {
  return step(past, future, (e) => e.undo(), 'Undid');
}

export function redo(): Promise<void> {
  return step(future, past, (e) => e.redo(), 'Redid');
}

/** For tests. */
export function resetUndo(): void {
  past = [];
  future = [];
  busy = false;
}

export function undoDepth(): { undo: number; redo: number } {
  return { undo: past.length, redo: future.length };
}
