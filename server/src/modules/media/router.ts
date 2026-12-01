import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { mediaApi } from "./api.ts";
import type { MediaService } from "./service.ts";

export function mountMedia(router: Router, service: MediaService): void {
  const api = mediaApi(service);
  router.add(ROUTES.mediaGet, api.getNowPlaying);
  router.add(ROUTES.mediaControl, api.controlMedia);
}
