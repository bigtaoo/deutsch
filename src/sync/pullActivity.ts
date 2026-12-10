// 拉取（FR-11.19）此刻在不在跑、上一次为什么失败 —— 给状态芯片看的（§0 变更 95 / §12.3.1）。
//
// 只活在内存里：重启之后启动那一下本来就会再拉一次，旧的失败原因留着只会误导。
// 「上次拉取**成功**的时刻」不在这里，它落库（pull.ts 的 recordPullAt），跨重启都要看得见。
//
// 单独成一个文件是为了让 useSyncStore 读它时不必把整个 trigger.ts（连带 drill / ai / backup）拽进来。

export interface PullActivity {
  /** 正在跑的那一趟从什么时候开始的；没在跑是 null。 */
  runningSince: number | null;
  /** 上一趟失败的原因（写给人看的）；上一趟成功了就是 null。 */
  lastError: string | null;
  /** 上一趟失败的时刻。 */
  lastErrorAt: number | null;
}

let activity: PullActivity = { runningSince: null, lastError: null, lastErrorAt: null };

export function getPullActivity(): PullActivity {
  return activity;
}

export function markPullStarted(at: number): void {
  activity = { ...activity, runningSince: at };
}

export function markPullSucceeded(): void {
  activity = { runningSince: null, lastError: null, lastErrorAt: null };
}

export function markPullFailed(message: string, at: number): void {
  activity = { runningSince: null, lastError: message, lastErrorAt: at };
}

/** 测试用。 */
export function resetPullActivityForTests(): void {
  activity = { runningSince: null, lastError: null, lastErrorAt: null };
}
