import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { sessionsApi } from "./api.ts";
import type { SessionService } from "./service.ts";

export function mountSessions(router: Router, service: SessionService): void {
  const api = sessionsApi(service);
  router.add(ROUTES.sessionsListAgents, api.listAgents);
  router.add(ROUTES.sessionsList, api.listSessions);
  router.add(ROUTES.sessionsCreate, api.createSession);
  router.add(ROUTES.sessionsGet, api.getSession);
  router.add(ROUTES.sessionsGetEnvironment, api.getEnvironment);
  router.add(ROUTES.sessionsUpdate, api.updateSession);
  router.add(ROUTES.sessionsDelete, api.deleteSession);
  router.add(ROUTES.sessionsSendPrompt, api.sendPrompt);
  router.add(ROUTES.sessionsCancelTurn, api.cancelTurn);
}
