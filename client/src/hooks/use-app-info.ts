import { useEffect, useState } from "react";
import type { AppInfo } from "../../../server/src/contract/ipc.ts";
import { readAppInfo } from "../../../server/src/contract/ipc-checks.ts";

/** 主人是谁、app 是哪一版（左下角的主人菜单用）。主进程给的也过一遍检查 */
export function useAppInfo(): AppInfo | undefined {
  const [info, setInfo] = useState<AppInfo | undefined>(undefined);
  useEffect(() => {
    window.deskmate.getAppInfo().then(
      (raw) => setInfo(readAppInfo(raw)),
      () => setInfo(undefined),
    );
  }, []);
  return info;
}
