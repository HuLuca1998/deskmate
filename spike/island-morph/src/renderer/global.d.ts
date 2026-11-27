interface LocalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Window {
  spike: import("../preload").SpikeApi;
}
