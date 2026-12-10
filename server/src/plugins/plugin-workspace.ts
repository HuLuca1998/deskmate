import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { ok } from "../contract/api/envelope.ts";
import { ApiError, ERRORS } from "../contract/api/errors.ts";
import { projectPath, readOpenTarget } from "../contract/open.ts";
import type { PluginManifest } from "../contract/plugins/manifest.ts";
import type { Cap } from "../modules/workspace/grants.ts";
import * as access from "../workspace/access.ts";
import { repoView } from "../workspace/git.ts";
import { fileError, resolveInside } from "../workspace/paths.ts";
import type { PluginApiDeps } from "./plugin-api.ts";
import { streamResources } from "./plugin-streams.ts";

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length > 4096 || value.includes("\0"))
    throw new ApiError(ERRORS.invalid, { field });
  return value;
}
function number(
  value: unknown,
  field: string,
  max: number,
  min = 1,
): number | undefined {
  if (value === undefined) return;
  const n =
    typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min || n > max)
    throw new ApiError(ERRORS.invalid, { field });
  return n;
}
function staged(value: unknown): boolean | undefined {
  if (value === undefined) return;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new ApiError(ERRORS.invalid, { field: "staged" });
}
const types: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
};
/** 内容通过已验证的句柄流出，不将整份文件放进内存。 */
async function content(
  root: string,
  rel: string,
  signal: AbortSignal,
): Promise<Response> {
  const target = await resolveInside(root, rel);
  const file = await open(
    target,
    constants.O_RDONLY | constants.O_NONBLOCK,
  ).catch((error) => {
    throw fileError(error, rel);
  });
  try {
    const stat = await file.stat();
    if (!stat.isFile())
      throw new ApiError(ERRORS.workspaceNotFile, { path: rel });
    if (stat.size > 32 * 1024 ** 2) throw new ApiError(ERRORS.tooLarge);
    signal.throwIfAborted();
    const stream = file.createReadStream({
      signal,
      end: Math.max(0, stat.size - 1),
    });
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
      headers: {
        "content-type":
          types[path.extname(rel).toLowerCase()] ?? "application/octet-stream",
        "content-length": String(stat.size),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    await file.close();
    throw error;
  }
}
/** 正在跑的 git 查询：键是「项目 + 参数 + 动作」，跑完就摘掉，不留结果 */
const flights = new Map<string, Promise<unknown>>();
function flight(key: string, run: () => Promise<unknown>): Promise<unknown> {
  let running = flights.get(key);
  if (!running) {
    running = run().finally(() => flights.delete(key));
    flights.set(key, running);
  }
  return running;
}

/** 所有工作区动作统一检查声明、来源和项目授权。 */
export async function handleWorkspaceApi(
  req: Request,
  id: string,
  action: string,
  m: PluginManifest,
  deps: PluginApiDeps,
): Promise<Response> {
  const service = deps.workspace;
  if (!service) throw new ApiError(ERRORS.notFound);
  const declared = m.permissions.workspace;
  const cap: Cap = action.startsWith("git.") ? "git" : "files";
  const special =
    action === "workspace.projects" ||
    action === "workspace.request" ||
    action === "workspace.open";
  if (
    special
      ? !declared || (!declared.files && !declared.git)
      : declared?.[cap] !== "read"
  )
    throw new ApiError(ERRORS.pluginPermission, { name: "workspace" });
  const post = [
    "workspace.open",
    "workspace.request",
    "workspace.stat",
    "workspace.watch",
    "workspace.unwatch",
    "git.update",
    "git.push",
  ].includes(action);
  if (req.method !== (post ? "POST" : "GET"))
    throw new ApiError(ERRORS.methodNotAllowed);
  let r: Record<string, unknown> = Object.fromEntries(
    new URL(req.url).searchParams,
  );
  if (post) {
    if (req.headers.get("content-type") !== "application/json")
      throw new ApiError(ERRORS.badJson);
    const body = await req.text();
    if (Buffer.byteLength(body) > 1024 ** 2)
      throw new ApiError(ERRORS.tooLarge);
    let raw: unknown;
    try {
      raw = JSON.parse(body);
    } catch {
      throw new ApiError(ERRORS.badJson);
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw new ApiError(ERRORS.invalid, { field: "body" });
    r = raw as Record<string, unknown>;
  }
  const reply = (data: unknown) =>
    new Response(
      JSON.stringify(ok(data, randomBytes(6).toString("base64url"))),
      { headers: { "content-type": "application/json" } },
    );
  if (action === "workspace.projects") return reply(service.listProjects());
  const project = text(r.project, "project");
  service.project(project);
  const source = deps.service.sourceOf(id);
  if (!source) throw new ApiError(ERRORS.pluginNotFound, { id });
  if (action === "workspace.request")
    return reply({
      granted: await service.requests.request(id, source, project, {
        files: declared?.files === "read",
        git: declared?.git === "read",
      }),
    });
  if (action === "workspace.open") {
    // 请宿主把一个目标开给主人看（adr-022 §3）。不给权限：这种目标要的能力没授权就不开，
    // 插件借「打开」探不出没授权的项目里有什么。agent 常给绝对路径，项目根里面的转成相对的
    if (!r.target || typeof r.target !== "object" || Array.isArray(r.target))
      throw new ApiError(ERRORS.invalid, { field: "target" });
    const t: Record<string, unknown> = { ...r.target, project };
    const kindCap: Cap = t.kind === "file" ? "files" : "git";
    if (
      declared?.[kindCap] !== "read" ||
      !service.grants.allowed(id, source, project, kindCap)
    )
      throw new ApiError(ERRORS.workspaceNotGranted, {
        project,
        cap: kindCap,
      });
    if (typeof t.path === "string" && t.path.startsWith("/"))
      t.path =
        projectPath(t.path, service.project(project).path) ??
        projectPath(t.path, await service.root(project)) ??
        t.path;
    const target = readOpenTarget(t);
    if (!target) throw new ApiError(ERRORS.invalid, { field: "target" });
    const session =
      r.session === undefined ? undefined : text(r.session, "session");
    if (session !== undefined && session.length > 128)
      throw new ApiError(ERRORS.invalid, { field: "session" });
    service.open({
      target,
      source: r.source === "follow" ? "follow" : "agent",
      ...(session ? { session } : {}),
    });
    return reply({ target });
  }
  // 退订只是放掉资源，撤销授权之后也要能退，不查授权
  if (action === "workspace.unwatch") {
    streamResources(id, r.stream).remove(`workspace:${project}`);
    return reply(null);
  }
  if (!service.grants.allowed(id, source, project, cap))
    throw new ApiError(ERRORS.workspaceNotGranted, { project, cap });
  if (action === "git.update" || action === "git.push") {
    // 写操作（adr-025）：清单要声明 gitWrite；「Git 写」按项目另问一次，主人不给就不做
    if (declared?.gitWrite !== true)
      throw new ApiError(ERRORS.pluginPermission, { name: "workspace" });
    const branch = text(r.branch, "branch");
    const granted = await service.requests.request(id, source, project, {
      files: false,
      git: false,
      gitWrite: true,
    });
    if (!granted)
      throw new ApiError(ERRORS.workspaceNotGranted, {
        project,
        cap: "gitWrite",
      });
    const repo = await service.repo(project);
    if (action === "git.update")
      return reply(await service.writer.update(repo, branch));
    // 推送：宿主出预览、画确认框，主人点了才照那份预览推；插件点名不了强推
    const plan = await service.writer.pushPlan(repo, branch);
    if (plan.aheadTotal === 0 && plan.behind === 0 && plan.remoteOid)
      return reply({ status: "upToDate" });
    const { id: pid, name } = service.project(project);
    const answer = await service.pushes.ask(id, { id: pid, name }, plan);
    if (answer.action === "cancel") return reply({ status: "cancelled" });
    return reply(
      await service.writer.push(repo, answer.plan, answer.action === "force"),
    );
  }
  if (action === "workspace.watch") {
    const resources = streamResources(id, r.stream);
    const key = `workspace:${project}`;
    if (!resources.has(key)) {
      const off = service.hub.subscribe(project, id, (notice) =>
        resources.send("workspace.invalidated", { project, ...notice }),
      );
      const offRevoke = service.grants.onRevoke((plugin, target) => {
        if (plugin !== id || (target !== undefined && target !== project))
          return;
        // 停掉监听前先发一条整片重取：开着的插件页面重取时拿到 40303，回到没授权的样子
        resources.send("workspace.invalidated", {
          project,
          epoch: 0,
          seq: 0,
          invalidatedDirs: [],
          invalidatedFiles: [],
          dirsOnly: false,
          git: { worktree: false, shared: false },
          resyncRequired: true,
        });
        resources.remove(key);
      });
      resources.add(key, () => {
        off();
        offRevoke();
      });
    }
    return reply(null);
  }
  if (action.startsWith("git.")) {
    // 同一个项目、同样的查询正在跑：共用那一次的结果。文件一变，文件页、Git 页、别的插件会同时来问同一件事，
    // 每问一次就是一两个 git 进程（adr-020 §2.3 的「单飞」）；授权上面已经各查各的了
    // 键里带插件：一个插件被撤销时中止的是它自己的查询，不连累别的插件正共用着的那一次
    const data = await flight(
      `${id}\0${project}\0${new URL(req.url).search}\0${action}`,
      async () => {
        const repo = await service.repo(project);
        const git = service.git.withSignal(service.revoked(id, project));
        switch (action) {
          case "git.repo":
            return repoView(repo);
          case "git.status":
            return git.status(repo);
          case "git.log":
            return git.log(repo, {
              limit: number(r.limit, "limit", 200),
              skip: number(r.skip, "skip", Number.MAX_SAFE_INTEGER, 0),
              // 看某个分支的历史（插件接口 1.10）；写法由 git.log 自己查
              ...(r.ref === undefined ? {} : { ref: text(r.ref, "ref") }),
            });
          case "git.commit":
            return git.commit(repo, text(r.commit, "commit"));
          case "git.commitFiles":
            return git.commitFiles(repo, text(r.commit, "commit"));
          case "git.refs":
            return git.refs(repo);
          case "git.worktrees":
            return git.worktrees(repo);
          case "git.stashes":
            return git.stashes(repo);
          case "git.numstat":
            return git.numstat(repo, { staged: staged(r.staged) });
          case "git.diff":
            return git.diff(repo, text(r.path, "path"), {
              staged: staged(r.staged),
              ...(r.commit === undefined
                ? {}
                : { commit: text(r.commit, "commit") }),
            });
        }
        throw new ApiError(ERRORS.notFound);
      },
    );
    return reply(data);
  } else {
    const root = await service.root(project);
    // 调用方走了、或者授权被撤销：正在读的就地停
    const signal = AbortSignal.any([req.signal, service.revoked(id, project)]);
    switch (action) {
      case "workspace.list":
        return reply(
          await access.list(root, text(r.dir ?? "", "dir"), {
            limit: number(r.limit, "limit", 20000),
          }),
        );
      case "workspace.stat": {
        if (
          !Array.isArray(r.paths) ||
          !r.paths.every((p) => typeof p === "string")
        )
          throw new ApiError(ERRORS.invalid, { field: "paths" });
        return reply(await access.stat(root, r.paths));
      }
      case "workspace.read": {
        const result = await access.read(root, text(r.path, "path"), {
          maxBytes: number(r.maxBytes, "maxBytes", 8 * 1024 ** 2),
          signal,
        });
        return reply(
          result.binary
            ? { binary: true, size: result.size }
            : {
                binary: false,
                size: result.size,
                text: result.bytes.toString("utf8"),
                truncated: result.truncated,
              },
        );
      }
      case "workspace.content":
        return content(root, text(r.path, "path"), signal);
    }
  }
  throw new ApiError(ERRORS.notFound);
}
