import { readSavedDock } from "../../contract/checks.ts";
import type { JsonFile } from "../../store/json-file.ts";

/** dockview 的版面：存、取。只查外形（readSavedDock），细节由界面交给 dockview 读 */
export class DockService {
  private readonly file: JsonFile;

  constructor(file: JsonFile) {
    this.file = file;
  }

  get(): Record<string, unknown> | null {
    return readSavedDock(this.file.read());
  }

  /** 外形不对回 false，由接口层回 40001 */
  save(raw: unknown): boolean {
    const layout = readSavedDock(raw);
    if (!layout) return false;
    this.file.write(layout);
    return true;
  }
}
