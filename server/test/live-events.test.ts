import { request, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveEvents, tabIdOf } from '../src/http/events';
import { client, makeApp, setupAndLogin, type TestApp } from './helpers';

describe('LiveEvents', () => {
  afterEach(() => vi.useRealTimers());

  it('sends changes close together as one event, naming the tabs behind them', () => {
    vi.useFakeTimers();
    const live = new LiveEvents(250);
    const got: string[] = [];
    live.add({ send: (d) => got.push(d), end: () => {} });
    live.changed('tab-a');
    live.changed('tab-a');
    live.changed(null);
    expect(got).toEqual([]);
    vi.advanceTimersByTime(250);
    expect(got.map((d) => JSON.parse(d) as unknown)).toEqual([{ origins: ['tab-a', null] }]);
    live.changed('tab-b');
    vi.advanceTimersByTime(250);
    expect(JSON.parse(got[1]!)).toEqual({ origins: ['tab-b'] });
  });

  it('ends every stream on close, and any that come later at once', () => {
    const live = new LiveEvents();
    const ended: string[] = [];
    live.add({ send: () => {}, end: () => ended.push('a') });
    live.close();
    live.add({ send: () => {}, end: () => ended.push('b') });
    expect(ended).toEqual(['a', 'b']);
    expect(live.size).toBe(0);
  });

  it('only takes tab ids that look like ours', () => {
    expect(tabIdOf('k3J9-x_2')).toBe('k3J9-x_2');
    expect(tabIdOf('a b')).toBeNull();
    expect(tabIdOf('x'.repeat(65))).toBeNull();
    expect(tabIdOf(['a'])).toBeNull();
  });
});

/** Opens GET /api/events on a real port (inject can't hold a stream open). */
function openStream(port: number, cookie?: string): Promise<{ res: IncomingMessage; next: (match: RegExp) => Promise<string> }> {
  return new Promise((resolve, reject) => {
    const req = request({ port, path: '/api/events', headers: cookie ? { cookie } : {} }, (res) => {
      let buffer = '';
      const waiting: { match: RegExp; done: (s: string) => void }[] = [];
      const check = () => {
        for (const w of [...waiting]) {
          const m = w.match.exec(buffer);
          if (m) {
            buffer = buffer.slice(m.index + m[0].length);
            waiting.splice(waiting.indexOf(w), 1);
            w.done(m[0]);
          }
        }
      };
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buffer += chunk;
        check();
      });
      resolve({
        res,
        next: (match) =>
          new Promise((done) => {
            waiting.push({ match, done });
            check();
          }),
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('GET /api/events', () => {
  let t: TestApp | null = null;
  afterEach(async () => {
    await t?.shutdown();
    t = null;
  });

  async function listening() {
    t = await makeApp();
    const cookie = await setupAndLogin(t);
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    return { cookie, port: (t.app.server.address() as AddressInfo).port };
  }

  it('tells an open stream about a change, and which tab made it', async () => {
    const { cookie, port } = await listening();
    const { res, next } = await openStream(port, cookie);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(res.headers['cache-control']).toBe('no-cache, no-transform');
    await next(/event: hello\n/);

    const api = client(t!.app, cookie);
    const created = await api('POST', '/api/cards', { title: 'Live one', columnId: 1 }, { 'x-tt-tab': 'tab-1' });
    expect(created.statusCode).toBe(201);
    expect(await next(/data: \{"origins".*\}\n/)).toContain('"origins":["tab-1"]');

    // A ticket a timer files has no tab behind it.
    t!.ctx.emit?.({ type: 'card_created', cardId: created.json<{ id: number }>().id, external: false });
    expect(await next(/data: \{"origins".*\}\n/)).toContain('"origins":[null]');
  });

  it('sends nothing for reads or failed changes', async () => {
    const { cookie, port } = await listening();
    const { next } = await openStream(port, cookie);
    await next(/event: hello\n/);
    const api = client(t!.app, cookie);
    await api('GET', '/api/board');
    expect((await api('PATCH', '/api/cards/999999', { expectedVersion: 0, title: 'x' })).statusCode).toBe(404);
    await api('POST', '/api/cards', { title: 'After', columnId: 1 }, { 'x-tt-tab': 'tab-2' });
    // The first change event is the create's: nothing came before it.
    expect(await next(/data: \{"origins".*\}\n/)).toContain('"origins":["tab-2"]');
  });

  it('needs a session', async () => {
    const { port } = await listening();
    const { res } = await openStream(port);
    expect(res.statusCode).toBe(401);
    res.resume();
  });

  it('ends open streams when the app shuts down', async () => {
    const { cookie, port } = await listening();
    const { res, next } = await openStream(port, cookie);
    await next(/event: hello\n/);
    const ended = new Promise<void>((done) => res.on('end', () => done()));
    await t!.shutdown();
    t = null;
    await ended;
  });
});
