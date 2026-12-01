type LocalRect = import("../geometry").Rect;
type ClientModel = import("../model").ClientModel;
type IslandLayout = import("../model").IslandLayout;
type Morph = import("../model").Morph;
type Page = import("../model").Page;
type Theme = import("../themes").Theme;
type DockviewCore = typeof import("dockview-core");
type DockviewApi = import("dockview-core").DockviewApi;
type TierId = import("../sizes").TierId;
type Placed = import("../grid").Placed;
type Cell = import("../grid").Cell;
type CatalogEntry = import("../modules").CatalogEntry;

/** 宠物，定义在 design/pet/pet.js，岛页面用 <script> 引入 */
/** 宠物在岛上的活动，定义在 design/pet/roam.js */
interface PetRoam {
  readonly state: string;
  setBounds(bounds: {
    width: number;
    camera: { x: number; width: number } | null;
    corner?: number;
  }): void;
  setState(state: string): void;
  setExpanded(on: boolean): void;
  notice(on: boolean): void;
  poke(): void;
  destroy(): void;
}

interface DeskmatePetApi {
  roam?(stage: HTMLElement, options: { size: number; skin?: string }): PetRoam;
  STATES: string[];
  LABELS: Record<string, string>;
  wrap(options: {
    skin?: string;
    state?: string;
    size?: number;
    light?: boolean;
  }): string;
}

interface Window {
  DeskmatePet?: DeskmatePetApi;
  spike: import("../preload").SpikeApi;
}
