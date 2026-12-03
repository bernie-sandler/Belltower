// Live updates: "something changed" pushed to open tabs over Server-Sent Events (GET /api/events,
// routes/events.ts), so an open board or card refreshes at once instead of at its next poll.
//
// An event carries no ticket data, only which tabs made the change (the x-tt-tab header of the
// requests), so a tab can skip its own echo; each tab then refetches what it may see, as it does
// when it polls. Changes close together go out as one event.

export interface LiveClient {
  send(data: string): void;
  end(): void;
}

export class LiveEvents {
  private readonly clients = new Set<LiveClient>();
  /** Tabs behind the changes waiting to go out; null for a change no tab made (a timer). */
  private origins = new Set<string | null>();
  private timer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(private readonly coalesceMs = 250) {}

  get size(): number {
    return this.clients.size;
  }

  /** Starts sending to `client`; returns the function that stops it. */
  add(client: LiveClient): () => void {
    if (this.closed) {
      client.end();
      return () => {};
    }
    this.clients.add(client);
    return () => {
      this.clients.delete(client);
    };
  }

  /** Something changed; `origin` is the tab that changed it, if any. */
  changed(origin: string | null): void {
    if (this.closed) return;
    this.origins.add(origin);
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), this.coalesceMs);
    this.timer.unref();
  }

  private flush(): void {
    this.timer = null;
    const data = JSON.stringify({ origins: [...this.origins] });
    this.origins = new Set();
    for (const client of this.clients) {
      try {
        client.send(data);
      } catch {
        // A stream that broke is dropped when it closes.
      }
    }
  }

  /** Ends every stream (the app is shutting down); later ones end at once. */
  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const client of this.clients) client.end();
    this.clients.clear();
  }
}

/** A tab id as the web app makes them (lib/ids.ts); anything else counts as no tab. */
export function tabIdOf(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null;
}
