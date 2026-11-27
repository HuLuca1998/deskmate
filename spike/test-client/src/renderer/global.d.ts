type LocalRect = import("../geometry").Rect;
type ClientModel = import("../model").ClientModel;
type IslandLayout = import("../model").IslandLayout;
type Morph = import("../model").Morph;
type TierId = import("../sizes").TierId;
type Placement = import("../grid").Placement;

interface Window {
  spike: import("../preload").SpikeApi;
}
