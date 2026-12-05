// Live updates: an event from another tab refetches at once, an echo of this tab's own change
// doesn't, the stream is only open while the tab is visible, and polling slows while it works.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TAB_ID } from './client';
import { isOwnEcho, RETRY_FIRST_MS, SILENT_MS, useLiveEvents } from './liveEvents';
import { liveRefreshTick, setLiveStream, STREAMING_TICKS } from './liveRefresh';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

class FakeEventSource {
  static CLOSED = 2;
  static all: FakeEventSource[] = [];
  readyState = 1;
  onmessage: ((e: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, () => void>();
  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
  hello() {
    this.listeners.get('hello')?.();
  }
  fail() {
    this.readyState = FakeEventSource.CLOSED;
    this.onerror?.();
  }
  message(origins: (string | null)[]) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ origins }) }));
  }
}

let visibility: DocumentVisibilityState = 'visible';
beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  vi.stubGlobal('EventSource', FakeEventSource);
});
afterAll(() => {
  delete (document as { visibilityState?: unknown }).visibilityState;
  vi.unstubAllGlobals();
});

let unmount: (() => void) | undefined;
beforeEach(() => {
  FakeEventSource.all = [];
  visibility = 'visible';
});
afterEach(() => {
  unmount?.();
  setLiveStream(false);
});

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  unmount = renderHook(() => useLiveEvents(), { wrapper }).unmount;
  const boardRefetches = () => invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === 'board').length;
  return { qc, boardRefetches };
}

describe('useLiveEvents', () => {
  it('refetches for a change made elsewhere, not for its own', () => {
    const { boardRefetches } = setup();
    const source = FakeEventSource.all[0]!;
    expect(source.url).toBe('/api/events');
    source.message([TAB_ID]);
    expect(boardRefetches()).toBe(0);
    source.message(['another-tab']);
    expect(boardRefetches()).toBe(1);
    source.message([null]); // a timer filed a ticket
    expect(boardRefetches()).toBe(2);
  });

  it('keeps the stream open only while the tab is visible', () => {
    setup();
    const first = FakeEventSource.all[0]!;
    act(() => {
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(first.readyState).toBe(FakeEventSource.CLOSED);
    act(() => {
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(FakeEventSource.all).toHaveLength(2);
  });

  it('catches up after reconnecting', () => {
    const { boardRefetches } = setup();
    const source = FakeEventSource.all[0]!;
    source.hello();
    expect(boardRefetches()).toBe(0);
    source.hello(); // the server ended the stream and the browser reconnected
    expect(boardRefetches()).toBe(1);
  });
});

describe('a stream that stops working', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is reopened when it goes quiet', () => {
    setup();
    FakeEventSource.all[0]!.hello();
    act(() => void vi.advanceTimersByTime(SILENT_MS + SILENT_MS / 4));
    expect(FakeEventSource.all[0]!.readyState).toBe(FakeEventSource.CLOSED);
    expect(FakeEventSource.all).toHaveLength(2);
  });

  it('is tried again, later each time, after the server refuses it', () => {
    setup();
    act(() => FakeEventSource.all[0]!.fail());
    act(() => void vi.advanceTimersByTime(RETRY_FIRST_MS));
    expect(FakeEventSource.all).toHaveLength(2);
    act(() => FakeEventSource.all[1]!.fail());
    act(() => void vi.advanceTimersByTime(RETRY_FIRST_MS));
    expect(FakeEventSource.all).toHaveLength(2); // waits twice as long now
    act(() => void vi.advanceTimersByTime(RETRY_FIRST_MS));
    expect(FakeEventSource.all).toHaveLength(3);
  });
});

describe('polling while the stream works', () => {
  it(`polls every ${STREAMING_TICKS}th tick once events arrive, and every tick when the stream drops`, () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, 'invalidateQueries');
    const polls = () => invalidate.mock.calls.filter(([f]) => f?.queryKey?.[0] === 'notifications').length;
    setLiveStream(true);
    for (let i = 0; i < STREAMING_TICKS * 2; i++) liveRefreshTick(qc);
    expect(polls()).toBe(2);
    setLiveStream(false);
    liveRefreshTick(qc);
    expect(polls()).toBe(3);
  });
});

describe('isOwnEcho', () => {
  it('is only an echo when every change came from this tab', () => {
    expect(isOwnEcho(JSON.stringify({ origins: ['me'] }), 'me')).toBe(true);
    expect(isOwnEcho(JSON.stringify({ origins: ['me', null] }), 'me')).toBe(false);
    expect(isOwnEcho('not json', 'me')).toBe(false);
  });
});
