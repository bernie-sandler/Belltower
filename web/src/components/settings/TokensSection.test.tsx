import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiTokenInfo } from '@tt/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TokensSection } from './TokensSection';

const token = (over: Partial<ApiTokenInfo>): ApiTokenInfo => ({
  id: 1,
  name: 'Uptime Kuma',
  prefix: 'tt_abcd',
  canComplete: false,
  scope: 'full',
  ringsBell: false,
  createdAt: '2026-10-01T15:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
  owner: null,
  ...over,
});

function setup(existing: ApiTokenInfo[] = [], opts: { mine?: boolean; me?: { id: number; role: 'admin' | 'member' } } = {}) {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/tokens' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      return json({ token: 'tt_secretsecretsecretsecret', info: token({ id: 9, name: body.name, scope: body.scope, canComplete: body.canComplete }) }, 201);
    }
    if (url === '/api/tokens/delete-revoked') return json({ deleted: existing.filter((t) => t.revokedAt).length });
    if (url === '/api/tokens') return json(existing);
    if (url === '/api/me' && opts.me) return json(opts.me);
    return json({ general: { appUrl: 'http://tower.lan:8080' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TokensSection mine={opts.mine} />
    </QueryClientProvider>,
  );
  const posted = () => {
    const call = fetchMock.mock.calls.find(([url, init]) => url === '/api/tokens' && init?.method === 'POST');
    return call ? JSON.parse(String(call[1]!.body)) : undefined;
  };
  const calls = (path: string) => fetchMock.mock.calls.filter(([url]) => url === path);
  return { posted, calls };
}

afterEach(() => vi.unstubAllGlobals());

describe('TokensSection', () => {
  it('creates a full token that may complete tickets, with the Uptime Kuma example', async () => {
    const { posted } = setup();
    fireEvent.change(screen.getByLabelText('New token for'), { target: { value: 'Uptime Kuma' } });
    fireEvent.click(screen.getByLabelText(/Recoveries may mark the ticket done/));
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    await waitFor(() => expect(posted()).toEqual({ name: 'Uptime Kuma', scope: 'full', canComplete: true, ringsBell: false }));
    expect(await screen.findByText(/Uptime Kuma: Notification type/)).toBeTruthy();
  });

  it('creates a read-only token with dashboard examples, and never asks it to complete tickets', async () => {
    const { posted } = setup([], { me: { id: 1, role: 'admin' } });
    fireEvent.click(screen.getByLabelText(/Recoveries may mark the ticket done/));
    fireEvent.click(await screen.findByLabelText(/New tickets ring the bell/));
    fireEvent.click(screen.getByLabelText(/Only read ticket counts/));
    expect(screen.queryByLabelText(/Recoveries may mark the ticket done/)).toBeNull();
    expect(screen.queryByLabelText(/New tickets ring the bell/)).toBeNull();
    fireEvent.change(screen.getByLabelText('New token for'), { target: { value: 'Homepage' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    await waitFor(() => expect(posted()).toEqual({ name: 'Homepage', scope: 'read', canComplete: false, ringsBell: false }));
    expect(await screen.findByText(/Homepage: an environment variable/)).toBeTruthy();
    expect(screen.getByText(/^HOMEPAGE_VAR_BELLTOWER_TOKEN=tt_/)).toBeTruthy();
    const homepage = screen.getByText(/type: customapi/).textContent;
    expect(homepage).toContain('url: http://tower.lan:8080/api/v1/summary');
    expect(homepage).toContain('Authorization: Bearer {{HOMEPAGE_VAR_BELLTOWER_TOKEN}}');
    expect(screen.getByText(/Authorization: !secret belltower_token/)).toBeTruthy();
    expect(screen.queryByText(/Uptime Kuma: Notification type/)).toBeNull();
  });

  it('creates a token whose tickets ring the bell, for a chat bot (admins only)', async () => {
    const { posted } = setup([], { me: { id: 1, role: 'admin' } });
    fireEvent.change(screen.getByLabelText('New token for'), { target: { value: 'Bernard' } });
    fireEvent.click(await screen.findByLabelText(/New tickets ring the bell/));
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    await waitFor(() => expect(posted()).toEqual({ name: 'Bernard', scope: 'full', canComplete: false, ringsBell: true }));
  });

  it('members aren’t offered the bell: it would reach every admin', async () => {
    setup([], { mine: true, me: { id: 5, role: 'member' } });
    expect(await screen.findByLabelText(/Recoveries may mark the ticket done/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText(/New tickets ring the bell/)).toBeNull());
  });

  it('marks read-only tokens and tokens that ring the bell in the list', async () => {
    setup([token({ id: 3, name: 'Bernard', ringsBell: true }), token({ id: 2, name: 'Homepage', scope: 'read' }), token({ id: 1, canComplete: true })]);
    expect(await screen.findByText(/read-only · never used/)).toBeTruthy();
    expect(screen.getByText(/can complete · never used/)).toBeTruthy();
    expect(screen.getByText(/rings the bell · never used/)).toBeTruthy();
  });

  it('shows whose each token is, and when a deactivated owner has stopped it', async () => {
    const alice = { id: 2, username: 'alice', displayName: 'Alice', role: 'member' as const, disabled: false, deleted: false };
    setup([token({ id: 2, name: 'Homepage', owner: alice }), token({ id: 1, owner: { ...alice, id: 3, displayName: 'Sam', disabled: true } })], {
      me: { id: 1, role: 'admin' },
    });
    expect(await screen.findByText('Alice')).toBeTruthy();
    expect(screen.getByText(/deactivated: stopped/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Automation' })).toBeTruthy();
  });

  it('Your tokens lists only your own, without an owner column', async () => {
    const me = { id: 2, username: 'alice', displayName: 'Alice', role: 'admin' as const, disabled: false, deleted: false };
    setup([token({ id: 2, name: 'Mine', owner: me }), token({ id: 1, name: 'Someone else’s', owner: { ...me, id: 3, displayName: 'Sam' } })], {
      mine: true,
      me,
    });
    expect(await screen.findByText('Mine')).toBeTruthy();
    expect(screen.queryByText('Someone else’s')).toBeNull();
    expect(screen.queryByText('Alice')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Your tokens' })).toBeTruthy();
  });
});

describe('deleting revoked tokens', () => {
  const list = [token({ id: 1, name: 'Live' }), token({ id: 2, name: 'Old', revokedAt: '2026-10-02T15:00:00.000Z' })];

  it('offers Delete only on revoked tokens, and Delete all revoked with a count', async () => {
    const { calls } = setup(list);
    const del = await screen.findByRole('button', { name: 'Delete “Old”' });
    expect(screen.queryByRole('button', { name: 'Delete “Live”' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Revoke' })).toHaveLength(1);
    fireEvent.click(del);
    await waitFor(() => expect(calls('/api/tokens/2/delete')).toHaveLength(1));
    expect(calls('/api/tokens/2/delete')[0]![1]!.method).toBe('POST');
  });

  it('Delete all revoked on Account → Your tokens asks for only your own', async () => {
    const { calls } = setup(
      list.map((t) => ({ ...t, owner: { id: 5, username: 'ada', displayName: 'Ada', role: 'admin' as const, disabled: false, deleted: false } })),
      { mine: true, me: { id: 5, role: 'admin' } },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all revoked (1)' }));
    await waitFor(() => expect(calls('/api/tokens/delete-revoked')).toHaveLength(1));
    expect(JSON.parse(String(calls('/api/tokens/delete-revoked')[0]![1]!.body))).toEqual({ mine: true });
  });
});
