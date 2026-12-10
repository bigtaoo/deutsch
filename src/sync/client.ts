// 和同步后端说话的唯一出口。上面的 docs.ts / session.ts 都只用这里的三个东西：
// syncFetch、三种错误类型。
//
// 错误分三类是因为**调用方对它们的反应完全不同**：
//   SyncAuthError     → 会话没了，要请用户重新登录（不能默默重试，重试一万次也是 401）
//   SyncConflictError → 远端更新了，按 §2.4 合并后重推（正常流程的一部分，不是故障）
//   其余 SyncApiError / 网络错误 → 进队列，等网络恢复再试（FR-11.10）

import { SYNC_API_BASE } from './config';

export class SyncApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'SyncApiError';
  }
}

/** 401：令牌过期、被撤销，或账号已被移出服务器白名单。 */
export class SyncAuthError extends SyncApiError {
  constructor(message: string) {
    super(401, message);
    this.name = 'SyncAuthError';
  }
}

/** 409：远端版本比本地记的新。body 是远端现值，直接拿去合并，不用再 GET 一次。 */
export class SyncConflictError extends SyncApiError {
  constructor(
    readonly version: number,
    readonly body: unknown,
  ) {
    super(409, '远端有更新的版本');
    this.name = 'SyncConflictError';
  }
}

/**
 * 等了 `ms` 毫秒服务器还没回话。status 记 0 —— 它不是服务器说的任何一个码，
 * 调用方按「网络错误」对待：进队列、下一次再试（FR-11.10）。
 */
export class SyncTimeoutError extends SyncApiError {
  constructor(readonly ms: number) {
    super(0, `服务器 ${Math.round(ms / 1000)} 秒没有回应`);
    this.name = 'SyncTimeoutError';
  }
}

/**
 * 一次请求默认最多等多久（§0 变更 95）。
 *
 * **没有死线的请求会把整条同步锁死**：iOS 把 WebView 挂起时，正在飞的 fetch 可能既不成功也不失败，
 * 永远停在那里；而拉取是单飞的（FR-11.19），后面每一次回前台拿到的都是这同一个不会回来的 Promise ——
 * 症状是「电脑上加的课，手机上好几天都不出来」，直到把 App 从后台划掉。
 * 同一种坏法在热更那条路上已经咬过四次（变更 50/52/59/61），这次轮到同步。
 *
 * 30 秒对一次列表 / 一份文档绰绰有余；慢的调用（问 AI、整批中译、下词库、推一整课）各自传 `timeoutMs`。
 */
export const SYNC_TIMEOUT_MS = 30_000;

export interface SyncRequestOptions {
  method?: 'GET' | 'PUT' | 'POST' | 'DELETE';
  body?: unknown;
  token?: string;
  signal?: AbortSignal;
  /** 这一次最多等多久，默认 `SYNC_TIMEOUT_MS`。包括读响应体的时间。 */
  timeoutMs?: number;
}

/**
 * 带死线的 `fetch`：到点就 abort，抛 `SyncTimeoutError`；调用方自己的 `signal` 照样生效。
 * `read` 在死线之内读响应体 —— 头回来了、体卡住，同样会把人锁死。
 *
 * 不用 `AbortSignal.any` / `AbortSignal.timeout`：前者 iOS 17.4 才有，这个壳要跑在更老的 WebView 上。
 */
export async function fetchWithTimeout<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const outer = init.signal ?? undefined;
  const onOuterAbort = () => controller.abort(outer?.reason);
  if (outer?.aborted) controller.abort(outer.reason);
  else outer?.addEventListener('abort', onOuterAbort, { once: true });

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // 有的 fetch 实现（以及测试里的 mock）不理 signal：另用一个 Promise 赛跑，保证到点一定 settle。
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new SyncTimeoutError(timeoutMs));
    }, timeoutMs);
  });
  // 输掉赛跑的那一方之后可能还会 reject，不能让它变成未处理的拒绝。
  deadline.catch(() => {});

  try {
    const work = (async () => read(await fetch(url, { ...init, signal: controller.signal })))();
    work.catch(() => {});
    return await Promise.race([work, deadline]);
  } catch (err) {
    if (timedOut) throw new SyncTimeoutError(timeoutMs);
    throw err;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuterAbort);
  }
}

interface ErrorBody {
  error?: string;
  code?: string;
  version?: number;
  body?: unknown;
}

/**
 * 发一次请求并解析 JSON。2xx 之外一律抛错 —— 让「失败」永远是异常，
 * 而不是一个调用方可能忘了检查的返回值（静默失败的备份比没有备份更危险）。
 */
export async function syncFetch<T>(path: string, options: SyncRequestOptions = {}): Promise<T> {
  const { method = 'GET', body, token, signal, timeoutMs = SYNC_TIMEOUT_MS } = options;

  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  return fetchWithTimeout(
    `${SYNC_API_BASE}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal },
    timeoutMs,
    async (response) => {
      if (response.ok) return (await response.json()) as T;

      const payload = (await response.json().catch(() => ({}))) as ErrorBody;
      if (response.status === 409) {
        throw new SyncConflictError(payload.version ?? 0, payload.body);
      }
      if (response.status === 401) {
        throw new SyncAuthError(payload.error ?? '会话已过期，请重新登录');
      }
      throw new SyncApiError(response.status, payload.error ?? `请求失败：HTTP ${response.status}`);
    },
  );
}
