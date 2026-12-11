import type { EventHub } from "../http/events-hub.ts";
import { DragService } from "../modules/drag/service.ts";
import { IslandService } from "../modules/island/service.ts";
import { PinService } from "../modules/pins/service.ts";
import type { SettingsService } from "../modules/settings/service.ts";
import { ClientMotion } from "../modules/stage/service.ts";
import type { UiService } from "../modules/ui/service.ts";

/**
 * 桌面那几样（灵动岛、固定小窗、拖组件、客户端的开合）：只有 Electron 外壳给得出真窗口（adr-030 §3）。
 * 外壳交一个工厂进来，core 拿它建出四个服务；没有外壳时用 inertDesktop——服务照常在、接口照常回，窗口全是空的。
 */
export interface DesktopParts {
  island: IslandService;
  pins: PinService;
  drag: DragService;
  motion: ClientMotion;
  /** 退出时收掉窗口 */
  destroy(): void;
}

export interface DesktopDeps {
  settings: SettingsService;
  events: EventHub;
  ui: UiService;
}

export type DesktopFactory = (deps: DesktopDeps) => DesktopParts;

type IslandDeps = ConstructorParameters<typeof IslandService>[1];
type PinDeps = ConstructorParameters<typeof PinService>[1];

/** 测试要看假窗口被怎么调的：从这里换成自己的 */
export interface InertFakes {
  island?: Partial<IslandDeps>;
  pins?: PinDeps;
}

const SCREEN = {
  bounds: { x: 0, y: 0, width: 1512, height: 982 },
  workArea: { x: 0, y: 38, width: 1512, height: 944 },
  internal: true,
};

/** 没有桌面：四个服务都在，窗口是空实现，岛永远不显示 */
export function inertDesktop(fakes: InertFakes = {}): DesktopFactory {
  return ({ settings, events }) => ({
    island: new IslandService(events, {
      screen: () => SCREEN,
      settings: () => settings.get().island,
      visible: () => false,
      window: {
        setBounds: () => {},
        setInteractive: () => {},
        setVisible: () => {},
      },
      openClient: () => {},
      toggleClient: () => {},
      closeClient: () => {},
      ...fakes.island,
    }),
    pins: new PinService(
      events,
      fakes.pins ?? { open: () => {}, close: () => {}, focus: () => {} },
    ),
    drag: new DragService(events, {
      layer: { show: () => {}, hide: () => {} },
      islandPanel: () => undefined,
      clientBounds: () => undefined,
    }),
    motion: new ClientMotion(
      events,
      {
        client: {
          isShown: () => false,
          isFocused: () => false,
          bounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
          show: () => {},
          hide: () => {},
          focus: () => {},
          capture: async () => null,
        },
        stage: {
          bounds: () => SCREEN.bounds,
          show: () => {},
          hide: () => {},
        },
        island: () => ({ x: 0, y: 0, width: 190, height: 38 }),
      },
      "closed",
    ),
    destroy: () => {},
  });
}
