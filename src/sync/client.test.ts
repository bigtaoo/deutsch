import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  syncFetch,
  SyncApiError,
  SyncAuthError,
  SyncConflictError,
  SyncTimeoutError,
  SYNC_TIMEOUT_MS,
} from './client';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('syncFetch', () => {
  it('带上 Bearer 与 JSON 头，并把响应解出来', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, { version: 7 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await syncFetch<{ version: number }>('/v1/docs/vocab', {
      method: 'PUT',
      token: 'tok',
      body: { baseVersion: 6, body: [] },
    });

    expect(result).toEqual({ version: 7 });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(init.method).toBe('PUT');
  });

  it('没有 body 时不发 Content-Type（GET 带着它只会让 CORS 预检变复杂）', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, {}));
    vi.stubGlobal('fetch', fetchMock);
    await syncFetch('/v1/me', { token: 'tok' });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
  });

  it('409 → SyncConflictError，且远端现值原样带出来（合并要用它）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(409, { code: 'conflict', version: 12, body: [{ id: 'w1' }] }),
      ),
    );

    const err = await syncFetch('/v1/docs/vocab', { method: 'PUT', token: 't', body: {} }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SyncConflictError);
    expect((err as SyncConflictError).version).toBe(12);
    expect((err as SyncConflictError).body).toEqual([{ id: 'w1' }]);
  });

  it('401 → SyncAuthError，带上服务器写给人看的原因', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(401, { error: '这个账号已不再被允许访问' })));
    const err = await syncFetch('/v1/me', { token: 't' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncAuthError);
    expect((err as SyncAuthError).message).toContain('不再被允许');
  });

  it('其他状态码 → SyncApiError，保留 status 供调用方分辨 404', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(404, { error: '文档不存在' })));
    const err = await syncFetch('/v1/docs/nope', { token: 't' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncApiError);
    expect((err as SyncApiError).status).toBe(404);
    expect(err).not.toBeInstanceOf(SyncAuthError);
  });

  it('错误响应体不是 JSON 也不会二次抛错', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>502</html>', { status: 502 })));
    const err = await syncFetch('/v1/docs', { token: 't' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncApiError);
    expect((err as SyncApiError).status).toBe(502);
  });
});

// §0 变更 95：手机上「电脑加的课一直不来」的成因之一 —— 一个永远不回来的请求，
// 加上一把不会过期的单飞锁，等于这个会话里再也拉不了。这里钉住第一半：每个请求都有死线。
describe('死线（§0 变更 95）', () => {
  /** 一个真的「永远不回来」的 fetch：连 abort 都不理（iOS 挂起 WebView 时就是这样）。 */
  function hangForever() {
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('请求永远不回来、也不理 abort：到点照样抛 SyncTimeoutError，而不是一直挂着', async () => {
    hangForever();
    const err = await syncFetch('/v1/docs', { token: 't', timeoutMs: 30 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncTimeoutError);
    // 它也是 SyncApiError —— 调用方原来对「请求失败」的处理（排队重试、记失败）原样接得住
    expect(err).toBeInstanceOf(SyncApiError);
    expect((err as SyncTimeoutError).ms).toBe(30);
  });

  it('到点会 abort 底层请求 —— 不留一个还在占着连接的请求', async () => {
    let seen: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        seen = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }),
    );
    const err = await syncFetch('/v1/docs', { token: 't', timeoutMs: 30 }).catch((e: unknown) => e);
    // 底层被 abort 抛的是 AbortError，但调用方看到的必须是「超时」，不是一个莫名其妙的「被取消」
    expect(err).toBeInstanceOf(SyncTimeoutError);
    expect(seen?.aborted).toBe(true);
  });

  it('响应头回来了、响应体却一直读不完：同样算超时（读体也在死线之内）', async () => {
    const neverEnds = new ReadableStream({ start() {} });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(neverEnds, { status: 200, headers: { 'content-type': 'application/json' } })),
    );
    const err = await syncFetch('/v1/docs', { token: 't', timeoutMs: 30 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SyncTimeoutError);
  });

  it('慢但在死线之内的响应照常返回 —— 死线不能误伤正常请求', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => setTimeout(() => resolve(jsonResponse(200, { ok: 1 })), 20))),
    );
    await expect(syncFetch('/v1/x', { token: 't', timeoutMs: 500 })).resolves.toEqual({ ok: 1 });
  });

  it('调用方自己取消的，仍然报「取消」而不是「超时」', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          }),
      ),
    );
    const controller = new AbortController();
    const pending = syncFetch('/v1/x', { token: 't', timeoutMs: 10_000, signal: controller.signal }).catch(
      (e: unknown) => e,
    );
    controller.abort();
    const err = await pending;
    expect(err).not.toBeInstanceOf(SyncTimeoutError);
    expect((err as Error).name).toBe('AbortError');
  });

  it('不传 timeoutMs 也有死线：默认 SYNC_TIMEOUT_MS', async () => {
    vi.useFakeTimers();
    hangForever();
    let settled: unknown = 'pending';
    void syncFetch('/v1/docs', { token: 't' }).catch((e: unknown) => {
      settled = e;
    });
    await vi.advanceTimersByTimeAsync(SYNC_TIMEOUT_MS - 1);
    expect(settled).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBeInstanceOf(SyncTimeoutError);
  });

  it('超时之后计时器已清，成功之后也清 —— 不留挂着的定时器', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(200, {})));
    await syncFetch('/v1/x', { token: 't' });
    expect(vi.getTimerCount()).toBe(0);
  });
});
