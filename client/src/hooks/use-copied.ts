import { useCallback, useEffect, useRef, useState } from "react";

/** 复制一段文字，成功后 copied 亮一小会儿（按钮上勾一下）；剪贴板不可用时静默 */
export function useCopied(ms = 1500): { copied: boolean; copy(text: string): void } {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback(
    (text: string) => {
      void navigator.clipboard?.writeText(text).then(
        () => {
          setCopied(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), ms);
        },
        () => {
          // 剪贴板不可用时静默
        },
      );
    },
    [ms],
  );
  return { copied, copy };
}
