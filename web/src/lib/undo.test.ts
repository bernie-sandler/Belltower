import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installGlobalKeyboard } from './keyboard';
import { pushLayer } from './layers';
import { toast } from './toast';
import { CannotUndo, recordUndo, redo, resetUndo, undo, undoDepth, type UndoEntry } from './undo';

vi.mock('./toast', () => ({ toast: vi.fn() }));

function entry(label: string, log: string[]): UndoEntry {
  return {
    label,
    undo: () => Promise.resolve(void log.push(`undo ${label}`)),
    redo: () => Promise.resolve(void log.push(`redo ${label}`)),
  };
}

beforeEach(() => {
  resetUndo();
  vi.mocked(toast).mockClear();
});

describe('the undo stack', () => {
  it('undoes the latest change first, and redoes it', async () => {
    const log: string[] = [];
    recordUndo(entry('a', log));
    recordUndo(entry('b', log));
    await undo();
    await undo();
    await redo();
    expect(log).toEqual(['undo b', 'undo a', 'redo a']);
    expect(toast).toHaveBeenLastCalledWith('Redid: a', expect.anything());
    expect(undoDepth()).toEqual({ undo: 1, redo: 1 });
  });

  it('keeps the last 20, and a new change drops what could be redone', async () => {
    const log: string[] = [];
    for (let i = 0; i < 25; i++) recordUndo(entry(String(i), log));
    expect(undoDepth().undo).toBe(20);
    await undo();
    recordUndo(entry('new', log));
    expect(undoDepth()).toEqual({ undo: 20, redo: 0 });
  });

  it('says when there is nothing to undo', async () => {
    await undo();
    expect(toast).toHaveBeenCalledWith('Nothing to undo', expect.anything());
  });

  it('drops an entry that can no longer be replayed, saying why', async () => {
    recordUndo({ label: 'x', undo: () => Promise.reject(new CannotUndo('Can’t undo: “X” changed since.')), redo: () => Promise.resolve() });
    await undo();
    expect(toast).toHaveBeenCalledWith('Can’t undo: “X” changed since.', { kind: 'warning' });
    expect(undoDepth()).toEqual({ undo: 0, redo: 0 });
  });

  it('runs one replay at a time', async () => {
    let finish = () => {};
    const log: string[] = [];
    recordUndo(entry('a', log));
    recordUndo({ label: 'slow', undo: () => new Promise<void>((done) => (finish = done)), redo: () => Promise.resolve() });
    const first = undo();
    await undo(); // ignored while "slow" is still going
    finish();
    await first;
    expect(log).toEqual([]);
    expect(undoDepth()).toEqual({ undo: 1, redo: 1 });
  });
});

describe('undo keys', () => {
  installGlobalKeyboard();
  afterEach(() => document.body.replaceChildren());

  const press = (init: KeyboardEventInit, target: EventTarget = document.body) => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };

  it('Ctrl/⌘+Z undoes, Ctrl/⌘+Shift+Z and Ctrl+Y redo', async () => {
    const log: string[] = [];
    recordUndo(entry('a', log));
    expect(press({ key: 'z', ctrlKey: true })).toBe(true);
    await vi.waitFor(() => expect(log).toEqual(['undo a']));
    press({ key: 'Z', metaKey: true, shiftKey: true });
    await vi.waitFor(() => expect(log).toEqual(['undo a', 'redo a']));
    press({ key: 'z', ctrlKey: true });
    await vi.waitFor(() => expect(log).toHaveLength(3));
    press({ key: 'y', ctrlKey: true });
    await vi.waitFor(() => expect(log).toEqual(['undo a', 'redo a', 'undo a', 'redo a']));
  });

  it('leaves the keys to a text field, and does nothing with a menu or dialog open', () => {
    const log: string[] = [];
    recordUndo(entry('a', log));
    const input = document.body.appendChild(document.createElement('textarea'));
    expect(press({ key: 'z', ctrlKey: true }, input)).toBe(false);

    const close = pushLayer(() => {}, { history: true });
    expect(press({ key: 'z', ctrlKey: true })).toBe(false);
    close();
    expect(undoDepth().undo).toBe(1);
  });

  it('works with the card view open', async () => {
    const log: string[] = [];
    recordUndo(entry('a', log));
    const close = pushLayer(() => {}, { modal: true }); // like the card view: no history entry
    expect(press({ key: 'z', ctrlKey: true })).toBe(true);
    close();
    await vi.waitFor(() => expect(log).toEqual(['undo a']));
  });
});
