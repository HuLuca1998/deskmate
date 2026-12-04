import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { ownerApi } from "./api.ts";
import type { OwnerService } from "./service.ts";

export function mountOwner(router: Router, service: OwnerService): void {
  const api = ownerApi(service);
  router.add(ROUTES.ownerListRequests, api.listRequests);
  router.add(ROUTES.ownerAnswerRequest, api.answerRequest);
}
