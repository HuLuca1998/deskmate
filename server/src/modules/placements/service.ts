import {
  type Place,
  type Placement,
  readPlacements,
} from "../../contract/placements.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";

/**
 * 首页和灵动岛的摆法：存在 placements-v1.json，变了推 placements.changed，
 * 客户端、固定的小窗口、岛、组件库窗口都跟着变。
 * 没存过的那一处是 null：界面用它自己的默认摆法。
 */
export class PlacementService {
  private readonly file: JsonFile;
  private readonly events: EventHub;
  private current: Record<Place, Placement[] | null>;

  constructor(file: JsonFile, events: EventHub) {
    this.file = file;
    this.events = events;
    const raw = file.read();
    const saved =
      typeof raw === "object" && raw !== null
        ? (raw as Record<string, unknown>)
        : {};
    this.current = {
      home: readPlacements(saved.home, "home") ?? null,
      island: readPlacements(saved.island, "island") ?? null,
    };
  }

  get(place: Place): Placement[] | null {
    return this.current[place];
  }

  /** 外形不对回 undefined，由接口层回 40001 */
  save(place: Place, raw: unknown): Placement[] | undefined {
    const items = readPlacements(raw, place);
    if (!items) return undefined;
    this.current = { ...this.current, [place]: items };
    this.file.write(this.current);
    this.events.publish("placements.changed", { place, items });
    return items;
  }
}
