import fs from "node:fs";
import path from "node:path";
import { BrowserWindow, type WebFrameMain } from "electron";
import type { SettingsService } from "../modules/settings/service.ts";
import {
  callApi,
  clickAt,
  findPluginFrame,
  wait,
  waitUntil,
} from "./workspace-plugin-dom.ts";

/**
 * 自查 --only=workspace-plugin 的「打开」链路（adr-022），接在文件页、Git 页都验过之后：
 * 1. 对话正文里的文件引用（反引号路径带行号、Markdown 链接）用真鼠标点 → 文件页开在对话右边、滚到那一行；
 * 2. 假 agent 经会话挂的 MCP 网关真调插件的 open_file → 对话里就地问主人（product.md 第 107 条）→ 点允许 → 文件开出来；
 * 3. current_view 读得到刚开的文件；show_changes 开到 Git 页的改动；
 * 4. 文件页固定到桌面后再打开 → 开在那个小窗里，主窗口不动（product.md 第 108 条）。
 */

/** 插件面板名：client/src/plugins/plugin-panels.ts 的 pluginPanelId("workspace", "files") */
const FILES_PANEL = "pluginWorkspaceFiles";
const TS_MARK = "OPEN_CHAIN_TS_MARK";
const MD_MARK = "OPEN_CHAIN_MD_MARK";

/** 看得见的那个元素的中心（dockview 把没在前面的面板留在页面里） */
function visibleCenter(
  win: BrowserWindow,
  selector: string,
): Promise<{ x: number; y: number } | null> {
  return win.webContents.executeJavaScript(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.getClientRects().length > 0);
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
}

const shows = (frame: WebFrameMain | undefined, text: string) =>
  frame
    ? (frame
        .executeJavaScript(
          `document.body.innerText.includes(${JSON.stringify(text)})`,
        )
        .catch(() => false) as Promise<boolean>)
    : Promise.resolve(false);

/** 开着的对话面板里的字 */
const chatText = (win: BrowserWindow, session: string) =>
  win.webContents.executeJavaScript(
    `document.querySelector('[data-chat-panel="${session}"]')?.innerText ?? ""`,
  ) as Promise<string>;

/** 等一件事成；等的时候对话里冒出权限卡就点「允许一次」。回点了几次 */
async function untilAllowing(
  win: BrowserWindow,
  done: () => Promise<boolean>,
  label: string,
): Promise<number> {
  let asked = 0;
  await waitUntil(
    async () => {
      if (await done()) return true;
      const allow = await visibleCenter(
        win,
        '[data-permission-kind="allow_once"]',
      );
      if (allow) {
        asked++;
        await clickAt(win, allow);
        await wait(300);
      }
      return false;
    },
    12000,
    label,
    150,
  );
  return asked;
}

/** 出错时把现场留下来：一张图，加主窗口的标签和文件页开头的字 */
async function dump(
  win: BrowserWindow,
  shot: (name: string) => Promise<void>,
): Promise<void> {
  await shot("open-failed").catch(() => {});
  const tabs = await win.webContents
    .executeJavaScript(
      `[...document.querySelectorAll('.dv-tab')].map((e) => (e.classList.contains('dv-active-tab') ? '*' : '') + e.textContent?.trim())`,
    )
    .catch(() => []);
  const text = await findPluginFrame(win, "files.html")
    ?.executeJavaScript(`document.body.innerText.slice(0, 400)`)
    .catch(() => "(frame gone)");
  console.log(
    `WORKSPACE_OPEN failed tabs=${JSON.stringify(tabs)} files=${JSON.stringify(text ?? null)}`,
  );
}

export async function runWorkspaceOpenCheck(
  win: BrowserWindow,
  o: Parameters<typeof openCheck>[1],
): Promise<void> {
  try {
    await openCheck(win, o);
  } catch (error) {
    await dump(win, o.shot);
    throw error;
  }
}

async function openCheck(
  win: BrowserWindow,
  o: {
    projectId: string;
    projectDir: string;
    settings: SettingsService;
    shot: (name: string) => Promise<void>;
  },
): Promise<void> {
  fs.mkdirSync(path.join(o.projectDir, "docs"), { recursive: true });
  fs.writeFileSync(
    path.join(o.projectDir, "docs/open-target.md"),
    `# Open target\n\nA note with a marker: ${MD_MARK}\n`,
  );
  fs.writeFileSync(
    path.join(o.projectDir, "src/open-target.ts"),
    Array.from({ length: 60 }, (_, i) =>
      i === 39
        ? `export const mark = "${TS_MARK}";`
        : `export const line${i + 1} = ${i + 1};`,
    ).join("\n"),
  );

  // 1. 对话里点文件引用
  const session = (await callApi(
    win,
    "POST",
    "/api/v1/sessions/createSession",
    {
      projectId: o.projectId,
      agent: "codex",
    },
  )) as { id: string };
  await wait(300);
  const prompt = (text: string) =>
    callApi(win, "POST", "/api/v1/sessions/sendPrompt", {
      id: session.id,
      text,
    });
  await prompt("refs src/open-target.ts:40 docs/open-target.md");
  await waitUntil(
    () =>
      win.webContents.executeJavaScript(
        `Boolean(document.querySelector('[data-chat-session="${session.id}"]'))`,
      ),
    5000,
    "chat session row in sidebar",
  );
  await win.webContents.executeJavaScript(
    `document.querySelector('[data-chat-session="${session.id}"]')?.click()`,
  );
  await waitUntil(
    async () => Boolean(await visibleCenter(win, "[data-file-ref]")),
    6000,
    "file references rendered in chat",
  );
  const refs = (await win.webContents.executeJavaScript(
    `[...document.querySelectorAll('[data-chat-panel="${session.id}"] [data-file-ref]')].map((e) => e.dataset.fileRef)`,
  )) as string[];
  console.log(`WORKSPACE_OPEN step1 refs=${JSON.stringify(refs)}`);

  const codeRef = await visibleCenter(
    win,
    '[data-file-ref^="src/open-target"]',
  );
  if (!codeRef) throw new Error("code file reference not found in chat");
  const clickedAt = Date.now();
  await clickAt(win, codeRef);
  await waitUntil(
    () => shows(findPluginFrame(win, "files.html"), TS_MARK),
    8000,
    "files page shows the referenced line after clicking it in chat",
  );
  const layout = (await win.webContents.executeJavaScript(`(() => {
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: Math.round(r.left), width: Math.round(r.width) }; };
    return {
      chat: rect(document.querySelector('[data-chat-panel="${session.id}"]')),
      files: rect([...document.querySelectorAll("iframe")].find((f) => (f.getAttribute("src") || "").includes("files.html"))),
    };
  })()`)) as {
    chat: { left: number; width: number } | null;
    files: { left: number; width: number } | null;
  };
  console.log(
    `WORKSPACE_OPEN step1 clickRef ms=${Date.now() - clickedAt} layout=${JSON.stringify(layout)}`,
  );
  if (
    !layout.chat ||
    !layout.files ||
    layout.chat.width < 300 ||
    layout.files.width < 300 ||
    layout.files.left < layout.chat.left + layout.chat.width - 2
  )
    throw new Error(
      `file should open to the right of the chat: ${JSON.stringify(layout)}`,
    );
  await wait(500);
  await o.shot("open-from-chat-dark");
  o.settings.patch({ appearance: { palette: "graphite", mode: "light" } });
  await wait(700);
  await o.shot("open-from-chat-light");
  o.settings.patch({ appearance: { palette: "graphite", mode: "dark" } });
  await wait(600);

  const docRef = await visibleCenter(win, '[data-file-ref*="open-target.md"]');
  if (!docRef) throw new Error("markdown link reference not found in chat");
  await clickAt(win, docRef);
  await waitUntil(
    () => shows(findPluginFrame(win, "files.html"), MD_MARK),
    8000,
    "files page shows the markdown file after clicking its link",
  );
  console.log("WORKSPACE_OPEN step1 markdown link opened");

  // 2. agent 调 open_file：就地问主人，允许后开出来
  await prompt('tool open_file {"path":"README.md"}');
  let askShot = false;
  const asked = await untilAllowing(
    win,
    async () => {
      if (
        !askShot &&
        (await visibleCenter(win, '[data-permission-kind="allow_once"]'))
      ) {
        askShot = true;
        await o.shot("tool-ask-dark");
      }
      return shows(findPluginFrame(win, "files.html"), "Demo Workspace Repo");
    },
    "README opened by the agent tool",
  );
  await waitUntil(
    async () => (await chatText(win, session.id)).includes("TOOL open_file"),
    8000,
    "agent got the open_file result",
  );
  const openResult = /TOOL open_file .*/.exec(await chatText(win, session.id));
  console.log(
    `WORKSPACE_OPEN step2 asked=${asked} result=${openResult?.[0].slice(0, 400)}`,
  );
  if (asked < 1)
    throw new Error("open_file should ask the owner in the chat first");

  // 3. current_view 读得到；show_changes 开到 Git 页
  await prompt("tool current_view {}");
  const viewAsked = await untilAllowing(
    win,
    async () => (await chatText(win, session.id)).includes("TOOL current_view"),
    "agent got the current_view result",
  );
  const view = /TOOL current_view .*/.exec(await chatText(win, session.id));
  console.log(
    `WORKSPACE_OPEN step3 current_view asked=${viewAsked} result=${view?.[0].slice(0, 500)}`,
  );
  if (!view?.[0].includes("README.md"))
    throw new Error("current_view should report the file just opened");

  await prompt('tool show_changes {"path":"src/app.ts"}');
  const changesAsked = await untilAllowing(
    win,
    async () =>
      Boolean(
        await findPluginFrame(win, "git.html")
          ?.executeJavaScript(
            `document.querySelectorAll('.diff-row.is-add').length > 0`,
          )
          .catch(() => false),
      ),
    "git page shows the diff opened by show_changes",
  );
  console.log(`WORKSPACE_OPEN step3 show_changes asked=${changesAsked}`);
  await wait(500);
  await o.shot("open-changes-dark");

  // 4. 文件页固定到桌面：再打开时开在小窗里，主窗口里不出现文件页
  await callApi(win, "POST", "/api/v1/pins/pinPanel", { panel: FILES_PANEL });
  const pinned = () =>
    BrowserWindow.getAllWindows()
      .filter((w) => w !== win && !w.isDestroyed())
      .flatMap((w) => w.webContents.mainFrame.framesInSubtree)
      .find(
        (f) =>
          f.url.startsWith("deskmate-plugin://workspace/") &&
          f.url.includes("files.html"),
      );
  await waitUntil(
    async () =>
      Boolean(
        await pinned()
          ?.executeJavaScript(
            `document.querySelectorAll('.tree-row').length >= 4`,
          )
          .catch(() => false),
      ),
    10000,
    "files page loaded in the pinned window",
  );
  await callApi(win, "POST", "/api/v1/ui/openTarget", {
    target: { kind: "file", project: o.projectId, path: "CHANGELOG.md" },
    source: "user",
  });
  await waitUntil(
    () => shows(pinned(), "release note entry"),
    8000,
    "pinned window shows the opened file",
  );
  const inMain = Boolean(findPluginFrame(win, "files.html"));
  console.log(
    `WORKSPACE_OPEN step4 pinnedOpened=true filesFrameInMain=${inMain}`,
  );
  if (inMain)
    throw new Error(
      "files page should stay in the pinned window, not the dock",
    );
  await callApi(win, "POST", "/api/v1/pins/unpinPanel", { panel: FILES_PANEL });
  await waitUntil(async () => !pinned(), 5000, "pinned window closed");
  console.log("WORKSPACE_OPEN done");
}
