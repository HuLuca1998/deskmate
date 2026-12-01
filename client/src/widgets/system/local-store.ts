/**
 * 系统组件自己记着的状态（现在只是样子，没接系统，用户 2026-12-01：「可以没有功能，光组件」）。
 * 每个窗口各一份：首页上和岛上的同一个组件互不影响。以后接上系统，就换成读系统的真值。
 */
export interface LocalStore<T> {
  get(): T;
  set(next: T): void;
  subscribe(notify: () => void): () => void;
}

export function localStore<T>(initial: T): LocalStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      value = next;
      for (const notify of listeners) notify();
    },
    subscribe(notify) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
  };
}
