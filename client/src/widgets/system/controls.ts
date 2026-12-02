import type { IconName, WidgetSpec } from "../registry.ts";
import { localStore } from "./local-store.ts";

/**
 * 控制中心那一类系统开关和滑杆：勿扰、无线局域网、蓝牙、音量、亮度。
 * 现在只是样子（stub）：只改自己记着的状态，不动系统。
 */

function toggle(id: string, icon: IconName, on: boolean): WidgetSpec {
  const state = localStore(on);
  return {
    id: `system.${id}`,
    name: `widgets:${id}.name`,
    description: `widgets:${id}.description`,
    sizes: [
      { w: 1, h: 1 },
      { w: 2, h: 1 },
    ],
    stub: true,
    view: (_size, { t }) => ({
      shape: "toggle",
      icon,
      label: t(`widgets:${id}.name`),
      note: t(state.get() ? "widgets:state.on" : "widgets:state.off"),
      on: state.get(),
    }),
    subscribe: state.subscribe,
    act(action) {
      if (action.type === "toggle") state.set(!state.get());
    },
  };
}

function slider(id: string, icon: IconName, value: number): WidgetSpec {
  const state = localStore(value);
  return {
    id: `system.${id}`,
    name: `widgets:${id}.name`,
    description: `widgets:${id}.description`,
    sizes: [
      { w: 2, h: 1 },
      { w: 3, h: 1 },
      { w: 4, h: 1 },
    ],
    stub: true,
    view: (_size, { t }) => ({ shape: "slider", icon, label: t(`widgets:${id}.name`), value: state.get() }),
    subscribe: state.subscribe,
    act(action) {
      if (action.type === "set") state.set(Math.min(1, Math.max(0, action.value)));
    },
  };
}

export const FOCUS = toggle("focus", "moon", false);
export const WIFI = toggle("wifi", "wifi", true);
export const BLUETOOTH = toggle("bluetooth", "bluetooth", true);
export const VOLUME = slider("volume", "volume", 0.6);
export const BRIGHTNESS = slider("brightness", "sun", 0.8);
