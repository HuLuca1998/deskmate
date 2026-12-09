/**
 * 开着的工作台登记在这里（docs/adr-023-会话工作台.md §3.5）：外壳的「打开」中介按对话找到它，
 * 让它把某个视图开出来。只有露着的对话面板才挂着工作台；藏在页签后面的没有——
 * 这时外壳先把对话面板切到前面，要开的视图留在这里，工作台一挂上就开。
 */
export interface WorkbenchHandle {
  /** 确保这个视图开着并切到前面；开不出来（没这个视图、对话让不出地方）回 false */
  show(key: string): boolean;
  /** 这个视图现在是不是露着（开着、且是它那一组亮着的页签） */
  showing(key: string): boolean;
}

const handles = new Map<string, WorkbenchHandle>();
/** 每个对话只留最后一个等着开的视图 */
const waiting = new Map<string, string>();

export function registerWorkbench(session: string, handle: WorkbenchHandle): () => void {
  handles.set(session, handle);
  const key = waiting.get(session);
  if (key !== undefined) {
    waiting.delete(session);
    handle.show(key);
  }
  return () => {
    if (handles.get(session) === handle) handles.delete(session);
  };
}

export const workbenchOf = (session: string): WorkbenchHandle | undefined => handles.get(session);

/** 工作台挂着就马上开；还没挂上（对话面板正在切到前面）就留着 */
export function showWhenReady(session: string, key: string): boolean {
  const handle = handles.get(session);
  if (handle) return handle.show(key);
  waiting.set(session, key);
  return true;
}

/** 对话面板关了：留着没开的不要了 */
export function dropWaiting(session: string): void {
  waiting.delete(session);
}
