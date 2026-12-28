import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { type Attachment, MAX_ATTACHMENTS } from "../../../../../server/src/contract/chat/attachments.ts";
import { uploadFile } from "../../../api/chat.ts";
import { useT } from "../../../i18n/use-t.ts";
import { ApiError } from "../../../lib/http.ts";
import { classify, fromFiles, mergeReady, type Pending, pastedName, room, shrinkTo } from "./model.ts";

/**
 * 输入框里的附件（adr-033）：选中就开始传，传的时候图片先用本机的预览画；
 * 传完的变成服务存好的样子，发送时只带这些。超过上限的不收，提示一句。
 */
export function useAttachments(sessionId: string, initial: readonly Attachment[]) {
  const { t } = useT();
  const [list, setList] = useState<Pending[]>(() => fromFiles(initial));
  const seq = useRef(0);
  const aborts = useRef(new Map<string, AbortController>());
  const latest = useRef(list);
  latest.current = list;

  // 面板关掉：还在传的停下，本机预览的地址放掉
  useEffect(
    () => () => {
      for (const a of aborts.current.values()) a.abort();
      for (const p of latest.current) if (p.preview) URL.revokeObjectURL(p.preview);
    },
    [],
  );

  const patch = useCallback((key: string, next: (p: Pending) => Pending) => {
    setList((all) => all.map((p) => (p.key === key ? next(p) : p)));
  }, []);

  const start = useCallback(
    (blob: Blob, name: string, kind: "image" | "file" | "text", preview?: string, lines?: number) => {
      const key = `u${++seq.current}`;
      const ctl = new AbortController();
      aborts.current.set(key, ctl);
      const item: Pending = {
        key,
        name,
        state: "uploading",
        kind,
        size: blob.size,
        ...(preview ? { preview } : {}),
        ...(lines !== undefined ? { lines } : {}),
      };
      setList((all) => [...all, item]);
      void (async () => {
        try {
          const body = kind === "image" ? await shrink(blob) : blob;
          const file = await uploadFile(sessionId, body, name, kind, ctl.signal);
          patch(key, (p) => ({
            key,
            name: p.name,
            state: "ready",
            file,
            ...(p.preview ? { preview: p.preview } : {}),
          }));
        } catch (err) {
          if (ctl.signal.aborted) return;
          const error = err instanceof ApiError && err.code === 41300 ? "chat:attach.tooBig" : "chat:attach.failed";
          patch(key, (p) => ({
            key,
            name: p.name,
            state: "error",
            kind,
            error,
            ...(p.preview ? { preview: p.preview } : {}),
          }));
        } finally {
          aborts.current.delete(key);
        }
      })();
    },
    [sessionId, patch],
  );

  /** 超过上限的那些不收：提示一句，回实际收下的个数 */
  const fit = useCallback(
    (want: number) => {
      const left = room(latest.current);
      if (want > left) toast.info(t("chat:attach.tooMany", { max: MAX_ATTACHMENTS }));
      return Math.min(want, left);
    },
    [t],
  );

  const add = useCallback(
    (files: readonly File[], pasted = false) => {
      const take = files.slice(0, fit(files.length));
      for (const f of take) {
        const c = classify(f);
        if ("error" in c) {
          setList((all) => [
            ...all,
            { key: `u${++seq.current}`, name: f.name, state: "error", kind: "file", error: c.error },
          ]);
          continue;
        }
        const fresh = () => pastedName(t("chat:attach.pastedImage"), f.type, new Date());
        const name = pasted && c.kind === "image" ? fresh() : f.name || fresh();
        start(f, name, c.kind, c.kind === "image" ? URL.createObjectURL(f) : undefined);
      }
    },
    [fit, start, t],
  );

  const addText = useCallback(
    (text: string) => {
      if (!fit(1)) return;
      const first =
        text
          .split("\n")
          .find((l) => l.trim())
          ?.trim()
          .slice(0, 80) || t("chat:attach.pastedTitle");
      start(new Blob([text], { type: "text/plain" }), first, "text", undefined, text.split("\n").length);
    },
    [fit, start, t],
  );

  const addFolder = useCallback(
    (path: string) => {
      if (!fit(1)) return;
      const name = path.replace(/\/+$/, "").split("/").pop() || path;
      setList((all) => [
        ...all,
        { key: `u${++seq.current}`, name, state: "ready", file: { kind: "folder", name, path } },
      ]);
    },
    [fit],
  );

  /** 拖进来的文件夹：浏览器给不出路径，收一张写着原因的卡 */
  const rejectFolder = useCallback((name: string) => {
    setList((all) => [
      ...all,
      { key: `u${++seq.current}`, name, state: "error", kind: "folder", error: "chat:attach.noFolderDrop" },
    ]);
  }, []);

  const remove = useCallback((key: string) => {
    aborts.current.get(key)?.abort();
    setList((all) => {
      const gone = all.find((p) => p.key === key);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return all.filter((p) => p.key !== key);
    });
  }, []);

  /** 整组换掉（发出去之后清空、放回输入框改、排队的拿回来） */
  const replace = useCallback((files: readonly Attachment[]) => {
    for (const a of aborts.current.values()) a.abort();
    for (const p of latest.current) if (p.preview) URL.revokeObjectURL(p.preview);
    setList(fromFiles(files, ++seq.current));
  }, []);

  /** 把传好的几个并进来（mergeReady）：不打断正在传的，不重复；装不下的说一声 */
  const merge = useCallback(
    (files: readonly Attachment[], front = false) => {
      if (files.length === 0) return;
      const seed = ++seq.current;
      if (mergeReady(latest.current, files, front, seed).over > 0)
        toast.info(t("chat:attach.tooMany", { max: MAX_ATTACHMENTS }));
      // 真并的时候按当时那份算：正好有一张传完了、连着并两次，都不会被这次盖掉
      setList((all) => mergeReady(all, files, front, seed).list);
    },
    [t],
  );

  return { list, add, addText, addFolder, rejectFolder, remove, replace, merge };
}

/** 图片太大就先缩：长边不超过 2000 像素，类型不变；缩不了的原样传 */
async function shrink(blob: Blob): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(blob);
    const to = shrinkTo(bitmap.width, bitmap.height, blob.type);
    if (!to) {
      bitmap.close();
      return blob;
    }
    const canvas = new OffscreenCanvas(to.width, to.height);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, to.width, to.height);
    bitmap.close();
    return await canvas.convertToBlob({ type: blob.type, quality: 0.9 });
  } catch {
    return blob;
  }
}
