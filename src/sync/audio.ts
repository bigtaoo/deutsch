// §0 变更 69：手动导入的课（教材）的音频也上服务器，别的设备自动下载。
//
// 形状照 DW 的课：标注层里记一个地址（`Lesson.audioRef`，服务器上按 SHA-256 定址的那一份），
// 缓存层里放音频本身。有地址的课打开就自动补齐（LessonPage 的 MissingMaterialBanner）。
//
// ── 上传：扫一遍，而不是排队 ──
// 「本机有音频、却还没有 audioRef，或本机这份是自己选的、还没传过（LessonCache.audioPendingUpload）」的手动课就是要传的。
// 不拿「audioRef 和本机字节数对不上」当判据：两台设备本地音频不同时，那样会各传各的、每次同步互相改一遍 audioRef。
// 这个判据本身是幂等的：传到一半关了页面、断了网、服务器 503，下一次扫到它还在那儿，
// 于是不需要一个持久化的队列来记「还有谁没传」—— 状态就在数据里。
// 扫的时机：启动 / 回前台 / 网络恢复（跟着 syncNow），以及导入或绑音频之后（scheduleAudioUpload）。
//
// ── 不做的 ──
// 删课不删服务器上那一份：按内容定址，同一份可能被另一课引用；一本书百来 MB，服务器有 5GB 额度。

import { getAllLessons } from '@/db/lessons';
import { getAllLessonCaches, getAudioBlob } from '@/db/cache';
import { SYNC_API_BASE, isSyncConfigured } from './config';
import { getSessionToken } from './session';
import { SYNC_TIMEOUT_MS, SyncApiError, SyncAuthError, fetchWithTimeout } from './client';
import type { Lesson, LessonCache } from '@/types/models';

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 这一课能不能从我们的服务器上补齐音频。 */
export function hasServerAudio(lesson: Lesson): boolean {
  return lesson.source.type === 'manual' && lesson.audioRef !== undefined;
}

/** 服务器说「没开音频存储」（503 audio_off）之后本次会话不再试。 */
let serverSaidOff = false;

/**
 * 传 / 下一份音频最多等多久：一分钟打底，再按 32 KB/s 给传输时间（10 MB ≈ 6 分钟）。
 * 不能用 `SYNC_TIMEOUT_MS` 那个 30 秒 —— 移动网络上一整本书的音轨真的会传那么久；
 * 但也不能不设：一次永远不回来的上传会让 `uploadPendingAudio` 的单飞锁一直占着（§0 变更 95）。
 */
export function transferTimeoutMs(bytes: number): number {
  return 60_000 + Math.ceil(bytes / 32_768) * 1000;
}

/**
 * 发一次请求，在死线之内连响应体一起读完（`read`）。
 * 默认死线 `SYNC_TIMEOUT_MS`，传 / 下音频的那两次按大小放宽。
 */
async function request<T>(
  path: string,
  init: RequestInit,
  read: (res: Response) => Promise<T>,
  timeoutMs: number = SYNC_TIMEOUT_MS,
): Promise<T> {
  const token = await getSessionToken();
  if (!token) throw new SyncAuthError('没登录同步');
  return fetchWithTimeout(
    `${SYNC_API_BASE}${path}`,
    { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } },
    timeoutMs,
    async (res) => {
      check(res);
      return read(res);
    },
  );
}

function check(res: Response): void {
  if (res.status === 401) throw new SyncAuthError('会话已过期，请重新登录');
  if (res.status === 503) {
    serverSaidOff = true;
    throw new SyncApiError(503, '这台服务器没有开音频存储');
  }
}

async function failed(res: Response): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  throw new SyncApiError(res.status, body.error ?? `请求失败：HTTP ${res.status}`);
}

/** 传一份（服务器上已经有就不传），返回它的地址。 */
export async function uploadAudio(blob: Blob): Promise<{ sha256: string; bytes: number }> {
  const sha256 = await sha256Hex(blob);
  const head = await request(`/v1/audio/${sha256}`, { method: 'HEAD' }, async (res) => {
    if (!res.ok && res.status !== 404) await failed(res);
    return res.status;
  });
  if (head === 404) {
    await request(
      `/v1/audio/${sha256}`,
      {
        method: 'PUT',
        body: blob,
        headers: { 'Content-Type': blob.type || 'application/octet-stream' },
      },
      async (res) => {
        if (!res.ok) await failed(res);
      },
      transferTimeoutMs(blob.size),
    );
  }
  return { sha256, bytes: blob.size };
}

/** 照 audioRef 下载，逐位校验过才返回 —— 名字就是哈希，对不上就是坏了，宁可报错也不存一份错的。 */
export async function downloadAudio(ref: { sha256: string; bytes: number }): Promise<Blob> {
  const blob = await request(
    `/v1/audio/${ref.sha256}`,
    {},
    async (res) => {
      if (!res.ok) await failed(res);
      return res.blob();
    },
    transferTimeoutMs(ref.bytes),
  );
  if (blob.size !== ref.bytes || (await sha256Hex(blob)) !== ref.sha256) {
    throw new Error('下载下来的音频和服务器记着的对不上（传输中断了？），再试一次');
  }
  return blob;
}

export interface UploadDeps {
  /** 写回 audioRef。由 useLessonStore 注入 —— 这里不直接 import 它，免得循环依赖。 */
  saveAudioRef: (lessonId: string, ref: { sha256: string; bytes: number }) => Promise<void>;
}

let deps: UploadDeps | null = null;
export function registerAudioUploadDeps(d: UploadDeps): void {
  deps = d;
}

/**
 * 要传的课：手动导入、本机有音频，且「还没有 audioRef」或「本机这份是自己后来选的」。
 * audioRef 对不上本机、又不是本机新选的 = 别的设备换过音频，那边的为准，这里不回传。
 */
export function needsUpload(lesson: Lesson, cache: LessonCache | undefined): boolean {
  return lesson.source.type === 'manual' && cache?.hasAudio === true && (!lesson.audioRef || cache.audioPendingUpload === true);
}

export async function lessonsNeedingUpload(): Promise<Lesson[]> {
  const cached = new Map((await getAllLessonCaches()).map((c) => [c.lessonId, c]));
  return (await getAllLessons()).filter((l) => needsUpload(l, cached.get(l.id)));
}

/**
 * 正在跑的那一趟。超过 `UPLOAD_STALE_MS` 还没回来就不再让后来的调用等它 ——
 * 每次请求都有死线，这只防一件事：**万一哪一步又漏了死线**，单飞锁不能变成
 * 「这个会话里再也不传了」（§0 变更 95，形状照热更的 `IN_FLIGHT_STALE_MS`）。
 * 上传本身是幂等的（先 HEAD 再 PUT），极端情况下两趟重叠也只是多问一次。
 */
let inFlight: { promise: Promise<number>; startedAt: number } | null = null;
const UPLOAD_STALE_MS = 30 * 60_000;

/**
 * 扫一遍、逐个传（串行：一次只把一课的音频读进内存）。返回这次传成功了几课。
 * 同一时间只跑一趟；没登录、没配同步、服务器没开时什么都不做。
 */
export function uploadPendingAudio(): Promise<number> {
  const now = Date.now();
  if (inFlight && now - inFlight.startedAt < UPLOAD_STALE_MS) return inFlight.promise;
  const entry = { promise: Promise.resolve(0), startedAt: now };
  entry.promise = (async () => {
    if (!isSyncConfigured() || serverSaidOff || !deps || !(await getSessionToken())) return 0;
    let done = 0;
    for (const lesson of await lessonsNeedingUpload()) {
      const blob = await getAudioBlob(lesson.id);
      if (!blob) continue;
      try {
        const ref = await uploadAudio(blob);
        await deps.saveAudioRef(lesson.id, ref);
        done++;
      } catch (err) {
        // 登录过期、服务器没开：后面的也一样会失败，停下等下一趟。其它错误只跳过这一课。
        if (err instanceof SyncAuthError || serverSaidOff) break;
        console.warn('[audio] 上传失败', lesson.id, err);
      }
    }
    return done;
  })().finally(() => {
    if (inFlight === entry) inFlight = null;
  });
  inFlight = entry;
  return entry.promise;
}

let timer: ReturnType<typeof setTimeout> | undefined;

/** 导入 / 绑音频之后调：等几秒（一次导几十课时只扫一趟）再扫。 */
export function scheduleAudioUpload(delayMs = 3000): void {
  clearTimeout(timer);
  timer = setTimeout(() => void uploadPendingAudio(), delayMs);
}

/** 测试用：清掉模块级状态。 */
export function resetAudioSyncForTests(): void {
  serverSaidOff = false;
  inFlight = null;
  deps = null;
  clearTimeout(timer);
}
