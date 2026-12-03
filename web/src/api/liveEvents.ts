// Live updates: the server pushes "something changed" over Server-Sent Events (GET /api/events),
// and the tab refetches what it shows at once (refreshForEvent) instead of at its next poll. Edits
// made in another browser show up in an open card within a moment.
//
// The stream is open only while the tab is visible: browsers allow six connections per host over
// plain HTTP, and hidden tabs shouldn't use them up. Coming back, the tab refreshes anyway
// (useLiveRefresh). Each event names the tabs behind the change; a change of this tab's own is
// already on screen. Polling keeps running, slower while events arrive, in case the stream fails
// or a proxy holds it back. The demo has no EventSource (demo/transport.ts), so it never opens one.
//
// The server pings every 25 seconds; a stream silent for SILENT_MS counts as dead (a dropped
// connection the browser didn't notice) and is reopened, with polling back to full speed meanwhile.
// One the server refused or that failed (a restart behind a proxy) is retried, waiting longer each
// time up to RETRY_MAX_MS.

import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { TAB_ID } from './client';
import { refreshForEvent, setLiveStream } from './liveRefresh';

export const SILENT_MS = 60_000;
export const RETRY_FIRST_MS = 5_000;
export const RETRY_MAX_MS = 60_000;

/** Whether an event only reports changes this tab made. */
export function isOwnEcho(data: string, tab = TAB_ID): boolean {
  try {
    const origins = (JSON.parse(data) as { origins?: unknown }).origins;
    return Array.isArray(origins) && origins.length > 0 && origins.every((o) => o === tab);
  } catch {
    return false;
  }
}

/** Mounted once, in the signed-in app shell. */
export function useLiveEvents(): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (typeof EventSource === 'undefined') return undefined;
    let source: EventSource | null = null;
    let lastHeard = 0;
    let retryMs = RETRY_FIRST_MS;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const open = () => {
      if (source || retry || document.visibilityState !== 'visible') return;
      const s = new EventSource('/api/events');
      source = s;
      lastHeard = Date.now();
      let hellos = 0;
      s.addEventListener('hello', () => {
        lastHeard = Date.now();
        retryMs = RETRY_FIRST_MS;
        setLiveStream(true);
        // Reconnected (the server ends each stream after a few minutes): catch up on the gap.
        if (hellos++ > 0) refreshForEvent(qc);
      });
      s.addEventListener('ping', () => {
        lastHeard = Date.now();
      });
      s.onmessage = (e: MessageEvent<string>) => {
        lastHeard = Date.now();
        if (!isOwnEcho(e.data)) refreshForEvent(qc);
      };
      s.onerror = () => {
        setLiveStream(false);
        // CONNECTING: the browser reconnects by itself. CLOSED: it gave up (an error status, or
        // signed out): try again later; polling carries on meanwhile.
        if (s.readyState === EventSource.CLOSED && source === s) {
          source = null;
          retryLater();
        }
      };
    };
    const retryLater = () => {
      if (retry) return;
      retry = setTimeout(() => {
        retry = null;
        open();
      }, retryMs);
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
    };
    const close = () => {
      source?.close();
      source = null;
      if (retry) clearTimeout(retry);
      retry = null;
      setLiveStream(false);
    };
    // A stream that has gone quiet is gone: start a new one.
    const watchdog = setInterval(() => {
      if (source && Date.now() - lastHeard > SILENT_MS) {
        close();
        open();
      }
    }, SILENT_MS / 4);
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') {
        close();
        return;
      }
      retryMs = RETRY_FIRST_MS;
      open();
    };

    open();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(watchdog);
      close();
    };
  }, [qc]);
}
