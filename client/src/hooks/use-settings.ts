import { useCallback, useEffect, useRef, useState } from "react";
import { patchSettings, readSettings, type Settings } from "../../../server/src/contract/settings.ts";

/**
 * 页面里的设置。改的时候先按本地算的画（手感），同时交给主进程；
 * 主进程检查、存盘后回来的那份为准，到了就换上（docs/rules/05-electron.md §3）。
 * 主进程发来的也当外来数据，过一遍 readSettings。
 */
export function useSettings(initial: Settings): {
  settings: Settings;
  patch(patch: unknown): void;
} {
  const [settings, setSettings] = useState(initial);
  const latest = useRef(initial);

  const accept = useCallback((raw: unknown) => {
    const next = readSettings(raw);
    latest.current = next;
    setSettings(next);
  }, []);

  useEffect(() => window.deskmate.onSettings(accept), [accept]);

  const patch = useCallback(
    (raw: unknown) => {
      const local = patchSettings(latest.current, raw);
      latest.current = local;
      setSettings(local);
      window.deskmate.patchSettings(raw).then(accept, (err: unknown) => {
        console.error("settings were not saved", err);
      });
    },
    [accept],
  );

  return { settings, patch };
}
