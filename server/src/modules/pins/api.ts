import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readPanelId } from "../../contract/pins.ts";
import type { Handler } from "../../http/router.ts";
import type { PinService } from "./service.ts";

/** 请求体里的 { panel }：格式不对回 40001 */
function panelOf(body: unknown): string {
  const raw =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>).panel
      : undefined;
  const panel = readPanelId(raw);
  if (!panel) throw new ApiError(ERRORS.invalid, { field: "panel" });
  return panel;
}

export const pinsApi = (service: PinService) => ({
  listPins: (() => service.list()) satisfies Handler,
  pinPanel: (({ body }) => service.pin(panelOf(body))) satisfies Handler,
  unpinPanel: (({ body }) => service.unpin(panelOf(body))) satisfies Handler,
});
