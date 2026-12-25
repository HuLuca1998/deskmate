import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { i18n } from "../i18n/index.ts";
import { copyText } from "../lib/copy-text.ts";

/** 复制一段文字，成功后 copied 亮一小会儿（按钮上勾一下）；没复制上提示一句 */
export function useCopied(ms = 1500): { copied: boolean; copy(text: string): void } {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback(
    (text: string) => {
      void copyText(text).then((ok) => {
        if (!ok) {
          // 没复制上要说：不然主人以为复制了，粘出来的是上一次的东西
          toast.error(i18n.t("common:copyFailed"), { id: "deskmate-copy-failed" });
          return;
        }
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), ms);
      });
    },
    [ms],
  );
  return { copied, copy };
}
