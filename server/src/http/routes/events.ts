// GET /api/events: live updates over Server-Sent Events (see ../events.ts). Needs a signed-in
// session like the rest of /api, but checks it without sliding its expiry (PASSIVE), so an open
// tab doesn't keep an idle session alive. Each stream ends after STREAM_MS and the browser
// reconnects, which checks the session again (a signed-out or expired one gets a 401 and stops).

import type { FastifyInstance } from 'fastify';
import type { LiveEvents } from '../events';
import { PASSIVE } from '../guard';

/** A `ping` event every so often: proxies and NAT keep an idle stream, and the browser knows it's alive. */
export const HEARTBEAT_MS = 25_000;
/** How long one stream lasts before the browser reconnects (plus up to a minute, so tabs spread out). */
export const STREAM_MS = 5 * 60_000;

export function registerEventRoutes(app: FastifyInstance, live: LiveEvents): void {
  app.get('/api/events', PASSIVE, (req, reply) => {
    reply.hijack(); // the stream is written by hand, so Fastify's onSend headers are set here
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      // no-transform: compression would hold events back; X-Accel-Buffering: nginx would too.
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
      'X-Content-Type-Options': 'nosniff',
    });
    // `retry`: how long the browser waits before reconnecting. The first event says the stream
    // works (the web app relies on polling less only once events actually arrive).
    res.write('retry: 5000\n\nevent: hello\ndata: {}\n\n');

    // Nothing is written once the stream has ended ('close' comes a little after end()), and a
    // broken connection's error is only the browser going away.
    let ended = false;
    const write = (chunk: string) => {
      if (!ended) res.write(chunk);
    };
    const end = () => {
      if (ended) return;
      ended = true;
      res.end();
    };
    res.on('error', () => {
      ended = true;
    });
    const remove = live.add({ send: (data) => write(`data: ${data}\n\n`), end });
    const heartbeat = setInterval(() => write('event: ping\ndata: {}\n\n'), HEARTBEAT_MS);
    const lifetime = setTimeout(end, STREAM_MS + Math.floor(Math.random() * 60_000));
    heartbeat.unref();
    lifetime.unref();
    res.on('close', () => {
      ended = true;
      clearInterval(heartbeat);
      clearTimeout(lifetime);
      remove();
    });
    req.log.debug('live updates stream opened');
  });
}
