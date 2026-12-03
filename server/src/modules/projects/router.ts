import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { projectsApi } from "./api.ts";
import type { ProjectService } from "./service.ts";

export function mountProjects(router: Router, service: ProjectService): void {
  const api = projectsApi(service);
  router.add(ROUTES.projectsList, api.listProjects);
  router.add(ROUTES.projectsAdd, api.addProject);
  router.add(ROUTES.projectsDelete, api.deleteProject);
  router.add(ROUTES.projectsOpen, api.openProject);
}
