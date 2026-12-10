/**
 * 首页 / 灵动岛编辑态的客户端同步器：
 * 连续快速进出编辑（如进场中段点完成、1 帧后又点编辑）时，单次 HTTP 写操作尚未返回、
 * 或上一次写操作的 WebSocket 回声（ui.editingChanged）晚一两帧到达，如果直接覆盖缓存，
 * 会把 editing 短暂打回 false 再切回 true，导致编辑角标 opacity 往回掉（跳变）。
 *
 * 做法：
 * 1. 串行合并本地写请求（同一时间最多 1 条 setEditing 在途，期间再次点击只更新 desired）；
 * 2. 用服务端返回的事件序号 seq 滤掉比已落盘状态更旧的 WS 回声；
 * 3. 本地写请求在途期间收到的外部 WS 事件先暂存，若其 seq 大于本地写完成后的 seq 则补上。
 */

export interface EditingState {
  editing: boolean;
  seq: number;
}

/** 跨进程 / HTTP 返回的数据按 unknown 逐项检查（硬规矩 4） */
export function readEditingState(raw: unknown): EditingState {
  if (typeof raw !== "object" || raw === null) return { editing: false, seq: 0 };
  const obj = raw as Record<string, unknown>;
  const seq = typeof obj.seq === "number" && Number.isInteger(obj.seq) && obj.seq >= 0 ? obj.seq : 0;
  return { editing: obj.editing === true, seq };
}

export interface EditingSync {
  /** 当前本地切换代次：用于在 getEditing 返回时识别是否已被更新的本地点击超越 */
  epoch(): number;
  /** 本地发起切换：立刻乐观写入缓存，并串行合并发往服务端 */
  set(
    next: boolean,
    send: (value: boolean) => Promise<EditingState>,
    apply: (value: boolean) => void,
    onError: () => void,
  ): void;
  /** 处理初始/重取 getEditing 返回值：若期间已有本地切换或比已知 seq 更旧，沿用当前缓存值 */
  acceptFetch(state: EditingState, startedEpoch: number, current: boolean | undefined): boolean;
  /** 处理 WS 推来的 ui.editingChanged */
  onEvent(editing: boolean, seq: number, apply: (value: boolean) => void): void;
  /** WS 断线补发重置（服务端可能重启，序号从头开始） */
  onReset(): void;
}

export function createEditingSync(): EditingSync {
  let inFlight = false;
  let desired: boolean | undefined;
  let lastSeq = 0;
  let localEpoch = 0;
  let pendingEvent: EditingState | undefined;

  const flush = async (
    send: (value: boolean) => Promise<EditingState>,
    apply: (value: boolean) => void,
    onError: () => void,
  ) => {
    inFlight = true;
    try {
      while (desired !== undefined) {
        const target = desired;
        const saved = await send(target);
        if (saved.seq > lastSeq) lastSeq = saved.seq;
        // 只有在途期间没有新的本地点击，才用服务端返回值收尾；有新点击则继续发最新目标
        if (desired === target) {
          desired = undefined;
          apply(saved.editing);
        }
      }
      if (pendingEvent && pendingEvent.seq > lastSeq) {
        lastSeq = pendingEvent.seq;
        apply(pendingEvent.editing);
      }
    } catch {
      desired = undefined;
      lastSeq = 0;
      onError();
    } finally {
      pendingEvent = undefined;
      inFlight = false;
    }
  };

  return {
    epoch: () => localEpoch,
    set(next, send, apply, onError) {
      localEpoch += 1;
      desired = next;
      apply(next);
      if (inFlight) return;
      void flush(send, apply, onError);
    },
    acceptFetch(state, startedEpoch, current) {
      if (inFlight || startedEpoch !== localEpoch) return current ?? state.editing;
      if (state.seq > 0 && state.seq < lastSeq) return current ?? state.editing;
      if (state.seq > lastSeq) lastSeq = state.seq;
      return state.editing;
    },
    onEvent(editing, seq, apply) {
      if (inFlight) {
        if (seq === 0 || seq >= (pendingEvent?.seq ?? 0)) {
          pendingEvent = { editing, seq };
        }
        return;
      }
      if (seq > 0 && seq <= lastSeq) return;
      if (seq > lastSeq) lastSeq = seq;
      apply(editing);
    },
    onReset() {
      lastSeq = 0;
      pendingEvent = undefined;
    },
  };
}

/** 当前窗口共用一份编辑态同步器（useEditing 与 useEvents 共享） */
export const editingSync = createEditingSync();
