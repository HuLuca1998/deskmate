import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import { patchSettings, type Settings } from "../../../server/src/contract/settings.ts";
import { getSettings, updateSettings } from "../api/settings.ts";
import { qk } from "../lib/query-keys.ts";
import { notifySaveFailed } from "../lib/save-failed.ts";
import { settingsLedger } from "./settings-ledger.ts";

/**
 * 界面里的设置。改的时候先按本地算的画（乐观更新，手感），同时交给 server；
 * server 检查、存盘后回来的那份为准（硬规矩 4）。别处改的经推送 settings.changed 写进缓存（useEvents）。
 * 没改上（连不上之类）就改回原来的值、说一声「没存上」（限速，拖颜色这类一秒改很多次的不刷屏），再重取一次。
 */
export function useSettings(initial: Settings): { settings: Settings; patch(patch: unknown): void } {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: qk.settings,
    // 作废后重取的是 server 现在的值；交回 initial 的话，一次失败或断线重置就整份跳回启动时的样子
    queryFn: getSettings,
    initialData: initial,
    staleTime: Number.POSITIVE_INFINITY,
  });
  // 显示的 = 服务确认过的那份 + 还在路上的改动（settings-ledger.ts）
  const ledger = useRef(settingsLedger<Settings>(patchSettings)).current;
  const patch = useCallback(
    (raw: unknown) => {
      const cached = queryClient.getQueryData<Settings>(qk.settings) ?? initial;
      queryClient.setQueryData(qk.settings, ledger.begin(cached, raw));
      updateSettings(raw).then(
        (saved) => queryClient.setQueryData(qk.settings, ledger.saved(raw, saved)),
        () => {
          // 没存上：拿掉这一个改动（别的还在路上的照样叠着）并说一声，再向 server 取一次真值
          const back = ledger.failed(raw);
          if (back) queryClient.setQueryData(qk.settings, back);
          notifySaveFailed();
          void queryClient.invalidateQueries({ queryKey: qk.settings });
        },
      );
    },
    [queryClient, initial, ledger],
  );
  return { settings: data, patch };
}
