type LocalRect = import("../geometry").Rect;
type ClientModel = import("../model").ClientModel;
type IslandLayout = import("../model").IslandLayout;
type Morph = import("../model").Morph;
type Page = import("../model").Page;
type HomeStyle = import("../model").HomeStyle;
type DockviewCore = typeof import("dockview-core");
type DockviewApi = import("dockview-core").DockviewApi;
type TierId = import("../sizes").TierId;
type Placed = import("../grid").Placed;
type Cell = import("../grid").Cell;
type CatalogEntry = import("../modules").CatalogEntry;

interface Window {
  spike: import("../preload").SpikeApi;
}
