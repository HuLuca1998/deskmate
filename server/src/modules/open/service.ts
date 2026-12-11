import type { Project } from "../../contract/chat/views.ts";
import type { OpenRequest } from "../../contract/open.ts";
import type { EventHub } from "../../http/events-hub.ts";

export class OpenService {
  private readonly projects: { get(id: string): Project };
  private readonly events: EventHub;

  constructor(projects: { get(id: string): Project }, events: EventHub) {
    this.projects = projects;
    this.events = events;
  }

  project(id: string): Project {
    return this.projects.get(id);
  }

  /** 把「打开」目标交给界面，由界面挑处理的插件（adr-022 §2）。 */
  open(request: OpenRequest): void {
    this.events.publish("ui.openTarget", request);
  }
}
