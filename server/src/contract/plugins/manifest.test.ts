import assert from "node:assert/strict";
import { test } from "node:test";
import { agentGrowth } from "./info.ts";
import { pageUrl, readManifest } from "./manifest.ts";
import {
  patchSettingsValues,
  readField,
  readSettingsValues,
} from "./settings-fields.ts";
import { isVersionRange, satisfiesRange } from "./version.ts";

const good = {
  id: "lyrics",
  name: "歌词",
  description: "逐字歌词",
  version: "0.1.0",
  engines: { deskmate: "^1.0" },
  main: "dist/main.js",
  ui: "dist/ui/",
  permissions: {
    hosts: ["https://lrclib.net", "https://*.music.126.net"],
    media: true,
  },
  contributes: {
    menu: [{ id: "main", title: "歌词", icon: "music", page: "index.html" }],
    widgets: [
      {
        id: "two-lines",
        title: "两行歌词",
        description: "当前句和下一句",
        sizes: [
          [4, 2],
          [6, 2],
        ],
      },
      {
        id: "cover",
        title: "封面",
        description: "页面组件",
        sizes: [[2, 2]],
        page: "cover.html",
      },
    ],
    desktop: [
      {
        id: "card",
        title: "桌面歌词",
        page: "card.html",
        width: 420,
        height: 320,
      },
    ],
    settings: {
      fields: [
        {
          key: "offset",
          type: "number",
          label: "偏移",
          default: 0,
          min: -5,
          max: 5,
          step: 0.1,
        },
      ],
      page: "settings.html",
    },
  },
};

const errorsOf = (raw: unknown): string[] => {
  const r = readManifest(raw);
  return r.ok ? [] : r.errors;
};

test("页面地址：带上 ui 目录；没有 ui 目录时就在仓库根", () => {
  assert.equal(
    pageUrl({ id: "lyrics", ui: "dist/ui" }, "index.html"),
    "deskmate-plugin://lyrics/dist/ui/index.html",
  );
  assert.equal(
    pageUrl({ id: "lyrics", ui: "" }, "a/b.html"),
    "deskmate-plugin://lyrics/a/b.html",
  );
});

test("清单：好的收下并规整", () => {
  const r = readManifest(good);
  assert.ok(r.ok);
  assert.equal(r.manifest.ui, "dist/ui");
  assert.equal(r.manifest.menu.length, 1);
  assert.deepEqual(r.manifest.widgets[0]?.places, ["home", "island"]);
  assert.deepEqual(
    r.manifest.widgets[1]?.places,
    ["home"],
    "页面组件只能放首页",
  );
  assert.equal(r.manifest.permissions.media, true);
  assert.equal(r.manifest.settings.fields.length, 1);
});

test("清单：只有必填项也能装，四个挂载处都可以没有", () => {
  const { contributes, main, ui, permissions, ...bare } = good;
  const r = readManifest(bare);
  assert.ok(r.ok);
  assert.deepEqual(r.manifest.menu, []);
  assert.deepEqual(r.manifest.permissions, {
    hosts: [],
    media: false,
    pet: false,
    systemMonitor: false,
    tools: false,
  });
});

test("清单：id 不合格、占了保留前缀的不收", () => {
  assert.deepEqual(errorsOf({ ...good, id: "Lyrics" }), ["id"]);
  assert.deepEqual(errorsOf({ ...good, id: "system" }), ["id"]);
  assert.deepEqual(errorsOf({ ...good, id: "demo" }), ["id"]);
  assert.deepEqual(errorsOf({ ...good, id: 3 }), ["id"]);
});

test("清单：路径不许跳出仓库", () => {
  assert.deepEqual(errorsOf({ ...good, main: "../x.js" }), ["main"]);
  assert.deepEqual(errorsOf({ ...good, main: "/etc/x.js" }), ["main"]);
  assert.deepEqual(errorsOf({ ...good, main: "dist/../../x.js" }), ["main"]);
  assert.deepEqual(errorsOf({ ...good, main: "dist/main.ts" }), ["main"]);
  const menu = [{ id: "m", title: "x", page: "a/../../b.html" }];
  assert.deepEqual(errorsOf({ ...good, contributes: { menu } }), [
    "contributes.menu.0",
  ]);
});

test("清单：地址只许 http/https/ws/wss 的主机，不许本 app 的插件协议", () => {
  const withHosts = (hosts: unknown) => ({ ...good, permissions: { hosts } });
  assert.deepEqual(errorsOf(withHosts(["deskmate-plugin://other"])), [
    "permissions.hosts.0",
  ]);
  assert.deepEqual(errorsOf(withHosts(["https://a.com/path"])), [
    "permissions.hosts.0",
  ]);
  assert.deepEqual(errorsOf(withHosts(["*"])), ["permissions.hosts.0"]);
  assert.deepEqual(errorsOf(withHosts(["file:///etc"])), [
    "permissions.hosts.0",
  ]);
  assert.deepEqual(errorsOf(withHosts(["wss://x.io:8443"])), []);
});

test("清单：组件尺寸、重复 id、版本写法", () => {
  const w = (sizes: unknown) => ({
    ...good,
    contributes: {
      widgets: [{ id: "w", title: "w", description: "d", sizes }],
    },
  });
  assert.deepEqual(errorsOf(w([[0, 1]])), ["contributes.widgets.0"]);
  assert.deepEqual(errorsOf(w([[22, 1]])), ["contributes.widgets.0"]);
  assert.deepEqual(
    errorsOf(
      w([
        [2, 2],
        [2, 2],
      ]),
    ),
    ["contributes.widgets.0"],
  );
  const dup = {
    ...good,
    contributes: { menu: [good.contributes.menu[0], good.contributes.menu[0]] },
  };
  assert.deepEqual(errorsOf(dup), ["contributes.menu.1"]);
  assert.deepEqual(errorsOf({ ...good, engines: { deskmate: "~1.0" } }), [
    "engines.deskmate",
  ]);
  assert.deepEqual(errorsOf({ ...good, version: "1.0" }), ["version"]);
});

test("清单：页面组件声明只放岛上时不收", () => {
  const widgets = [
    {
      id: "w",
      title: "w",
      description: "d",
      sizes: [[1, 1]],
      page: "w.html",
      places: ["island"],
    },
  ];
  assert.deepEqual(errorsOf({ ...good, contributes: { widgets } }), [
    "contributes.widgets.0",
  ]);
});

test("清单：不是对象", () => {
  assert.deepEqual(errorsOf(null), ["manifest"]);
  assert.deepEqual(errorsOf([good]), ["manifest"]);
});

test("版本范围", () => {
  assert.ok(satisfiesRange("^1.0", "1.4.2"));
  assert.ok(!satisfiesRange("^1.2", "1.1.9"));
  assert.ok(!satisfiesRange("^1.0", "2.0.0"));
  assert.ok(satisfiesRange("^0.3", "0.3.9"));
  assert.ok(!satisfiesRange("^0.3", "0.4.0"), "0.x 的次版本号也要相同");
  assert.ok(satisfiesRange(">=1.2.3", "3.0.0"));
  assert.ok(!satisfiesRange(">=1.2.3", "1.2.2"));
  assert.ok(satisfiesRange("1.0.0", "1.0.0"));
  assert.ok(!satisfiesRange("1.0.0", "1.0.1"));
  assert.ok(satisfiesRange("*", "9.9.9"));
  assert.ok(isVersionRange("^1"));
  assert.ok(!isVersionRange("~1.0"));
  assert.ok(!isVersionRange("latest"));
});

test("设置项：各种类型的好坏", () => {
  assert.ok(
    readField({ key: "on", type: "toggle", label: "开", default: true }),
  );
  assert.equal(
    readField({ key: "on", type: "toggle", label: "开", default: "true" }),
    undefined,
  );
  assert.equal(
    readField({
      key: "n",
      type: "number",
      label: "n",
      default: 9,
      min: 0,
      max: 5,
    }),
    undefined,
  );
  assert.equal(
    readField({
      key: "n",
      type: "number",
      label: "n",
      default: 1,
      min: 5,
      max: 0,
    }),
    undefined,
  );
  assert.equal(
    readField({ key: "c", type: "color", label: "c", default: "red" }),
    undefined,
  );
  const choice = {
    key: "c",
    type: "choice",
    label: "c",
    default: "b",
    options: [{ value: "a", label: "A" }],
  };
  assert.equal(readField(choice), undefined, "默认值不在选项里");
  assert.equal(
    readField({ key: "Bad Key", type: "toggle", label: "x", default: true }),
    undefined,
  );
  assert.equal(
    readField({ key: "x", type: "slider", label: "x", default: 1 }),
    undefined,
  );
});

test("设置值：读回来缺的补默认、坏的退默认；改的时候坏一项整批不收", () => {
  const fields = [
    readField({
      key: "offset",
      type: "number",
      label: "偏移",
      default: 0,
      min: -5,
      max: 5,
      step: 0.5,
    }),
    readField({ key: "on", type: "toggle", label: "开", default: true }),
  ].filter((f) => f !== undefined);
  assert.equal(fields.length, 2);
  assert.deepEqual(readSettingsValues(fields, { offset: 9, extra: 1 }), {
    offset: 0,
    on: true,
  });
  assert.deepEqual(readSettingsValues(fields, null), { offset: 0, on: true });
  const cur = readSettingsValues(fields, {});
  assert.deepEqual(patchSettingsValues(fields, cur, { offset: 1.5 }), {
    values: { offset: 1.5, on: true },
  });
  assert.deepEqual(
    patchSettingsValues(fields, cur, { offset: 1.2 }),
    { badKey: "offset" },
    "不在步长上",
  );
  assert.deepEqual(patchSettingsValues(fields, cur, { offset: 1, nope: 1 }), {
    badKey: "nope",
  });
  assert.deepEqual(patchSettingsValues(fields, cur, [1]), { badKey: "" });
});

test("清单：通配只许落在至少两段的域名上；桌面卡片不能大到挡住屏幕", () => {
  const withHosts = (hosts: unknown) => ({ ...good, permissions: { hosts } });
  assert.deepEqual(errorsOf(withHosts(["https://*.com"])), [
    "permissions.hosts.0",
  ]);
  assert.deepEqual(errorsOf(withHosts(["https://*.music.126.net"])), []);
  const card = (width: number, height: number) => ({
    ...good,
    contributes: {
      desktop: [{ id: "c", title: "c", page: "c.html", width, height }],
    },
  });
  assert.deepEqual(errorsOf(card(640, 360)), []);
  assert.deepEqual(errorsOf(card(641, 200)), ["contributes.desktop.0"]);
  assert.deepEqual(errorsOf(card(400, 361)), ["contributes.desktop.0"]);
});

test("tools 权限必须有后台 main", () => {
  const base = {
    id: "sample",
    name: "sample",
    description: "d",
    version: "1.0.0",
    engines: { deskmate: "^1.0" },
    permissions: { tools: true },
  };
  assert.deepEqual(readManifest(base), {
    ok: false,
    errors: ["permissions.tools"],
  });
  assert.equal(readManifest({ ...base, main: "main.js" }).ok, true);
});

test("1.7 工作区清单：只认 read、空对象没声明、opens 和 launcher 限制", () => {
  const parse = (workspace: unknown, contributes: unknown = {}) =>
    readManifest({ ...good, permissions: { workspace }, contributes });
  for (const cap of ["files", "git"])
    for (const bad of ["write", true, null, 1]) {
      const r = parse({ [cap]: bad });
      assert.ok(!r.ok);
      assert.ok(r.errors.includes("permissions.workspace"));
    }
  const empty = parse({});
  assert.ok(empty.ok);
  assert.equal(empty.manifest.permissions.workspace, undefined);
  const opens = [{ kind: "file", exts: [".ts", ".tsx"] }, { kind: "gitDiff" }];
  const launcher = [
    { id: "workbench", title: "工作台", icon: "folder", page: "index.html" },
  ];
  const valid = parse({ files: "read", git: "read" }, { opens, launcher });
  assert.ok(valid.ok);
  assert.deepEqual(valid.manifest.permissions.workspace, {
    files: "read",
    git: "read",
  });
  assert.deepEqual(valid.manifest.opens, opens);
  assert.deepEqual(valid.manifest.launcher, launcher);
  for (const opens of [
    [{ kind: "wrong" }],
    [{ kind: "file", exts: ["TS"] }],
    [{ kind: "file", exts: [".TS"] }],
    [{ kind: "file", exts: Array(51).fill(".ts") }],
  ]) {
    const r = parse({}, { opens });
    assert.ok(!r.ok);
    assert.ok(r.errors.includes("contributes.opens"));
  }
  for (const invalidLauncher of [
    Array.from({ length: 5 }, (_, n) => ({
      ...valid.manifest.launcher?.[0],
      id: `item${n}`,
    })),
    [{ ...launcher[0], page: "../bad.html" }],
  ])
    assert.equal(parse({}, { launcher: invalidLauncher }).ok, false);
});

test("1.8 opens 可以指定由哪个菜单页处理：只能指自己声明过的菜单项", () => {
  const menu = [
    { id: "files", title: "文件", icon: "folder", page: "files.html" },
    { id: "git", title: "Git", icon: "git-branch", page: "git.html" },
  ];
  const parse = (opens: unknown) =>
    readManifest({ ...good, contributes: { menu, opens } });
  const ok = parse([{ kind: "file" }, { kind: "gitDiff", menu: "git" }]);
  assert.ok(ok.ok);
  assert.deepEqual(ok.manifest.opens, [
    { kind: "file" },
    { kind: "gitDiff", menu: "git" },
  ]);
  for (const bad of ["nope", "", 1]) {
    const r = parse([{ kind: "file", menu: bad }]);
    assert.ok(!r.ok, String(bad));
    assert.ok(r.errors.includes("contributes.opens"));
  }
});

test("1.11 的三项权限：context 要后台、freeTools 要先有 tools、dataQuota 1～16 的整数", () => {
  const ok = readManifest({
    ...good,
    permissions: {
      ...good.permissions,
      tools: true,
      context: true,
      freeTools: ["memory_save", "memory_save"],
      dataQuota: 16,
    },
  });
  assert.ok(ok.ok);
  assert.equal(ok.manifest.permissions.context, true);
  assert.deepEqual(ok.manifest.permissions.freeTools, ["memory_save"]);
  assert.equal(ok.manifest.permissions.dataQuota, 16);
  const one = readManifest({ ...good, permissions: { dataQuota: 1 } });
  assert.ok(one.ok);
  assert.equal(
    one.manifest.permissions.dataQuota,
    undefined,
    "1 MB 就是默认，不记",
  );
  const bad = (permissions: Record<string, unknown>, extra = {}) => {
    const r = readManifest({ ...good, ...extra, permissions });
    return r.ok ? [] : r.errors;
  };
  assert.deepEqual(bad({ freeTools: ["a"] }), ["permissions.freeTools"]);
  assert.deepEqual(bad({ tools: true, freeTools: ["Bad-Name"] }), [
    "permissions.freeTools",
  ]);
  assert.deepEqual(bad({ dataQuota: 17 }), ["permissions.dataQuota"]);
  assert.deepEqual(bad({ dataQuota: 1.5 }), ["permissions.dataQuota"]);
  assert.deepEqual(bad({ context: "yes" }), ["permissions.context"]);
  assert.deepEqual(bad({ context: true }, { main: undefined }), [
    "permissions.context",
  ]);
});

test("agentGrowth：新要开场带入、新加免问工具、配额变大才算多要", () => {
  const base = {
    hosts: [],
    media: false,
    pet: false,
    systemMonitor: false,
    tools: true,
  };
  assert.deepEqual(agentGrowth(base, base), {});
  assert.deepEqual(
    agentGrowth(
      { ...base, context: true, freeTools: ["a", "b"], dataQuota: 8 },
      { ...base, freeTools: ["a"], dataQuota: 4 },
    ),
    { addedContext: true, addedFreeTools: ["b"], grewDataQuota: 8 },
  );
  assert.deepEqual(
    agentGrowth(
      { ...base, dataQuota: 2 },
      { ...base, context: true, dataQuota: 8 },
    ),
    {},
  );
});
