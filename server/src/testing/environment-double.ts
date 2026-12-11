import os from "node:os";
import path from "node:path";
import { EnvironmentService } from "../modules/environment/service.ts";
import { JsonFile } from "../store/json-file.ts";

/** 测试用：不读主人的 shell、不联网、不碰真目录的环境服务（PATH 指向一个不存在的目录） */
export function memoryEnvironment(events: {
  publish(type: "environment.changed", payload: unknown): unknown;
}): EnvironmentService {
  return new EnvironmentService({
    home: os.tmpdir(),
    tools: path.join(os.tmpdir(), "deskmate-env-test-tools"),
    store: new JsonFile(undefined, "environment-v1.json"),
    events,
    fetch: () => Promise.reject(new Error("offline")),
    arch: "arm64",
    shell: "/bin/zsh",
    openInTerminal: async () => {},
    readShell: async () => ({ PATH: "/nonexistent-deskmate-bin" }),
    known: [],
    base: {},
  });
}
