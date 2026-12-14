import assert from "node:assert/strict";
import { test } from "node:test";
import {
  pickManifest,
  pickPatch,
  type Release,
  readManifest,
} from "./releases.ts";

const raw = {
  version: "0.2.0",
  electron: "45.5.0",
  arch: "arm64",
  app: { name: "Deskmate-0.2.0-app.tar.gz", size: 123, sha256: "a".repeat(64) },
  full: {
    name: "Deskmate-0.2.0-darwin-arm64.zip",
    size: 456,
    sha256: "b".repeat(64),
  },
};

const release: Release = {
  version: raw.version,
  notes: "",
  publishedAt: "",
  url: "",
  assets: [
    {
      name: "Deskmate-0.1.0-manifest.json",
      size: 42,
      url: "https://example.com/old",
    },
    { name: raw.app.name, size: raw.app.size, url: "https://example.com/app" },
    {
      name: "Deskmate-0.2.0-manifest.json",
      size: 42,
      url: "https://example.com/manifest",
    },
  ],
};

test("manifest 逐项验读并按发布版本选 asset", () => {
  assert.deepEqual(readManifest(raw), raw);
  assert.equal(
    pickManifest(release, "arm64")?.url,
    "https://example.com/manifest",
  );
});

const invalid = [
  ["缺少架构", { ...raw, arch: undefined }],
  ["版本号不对", { ...raw, version: "v0.2.0" }],
  ["Electron 版本号不对", { ...raw, electron: "" }],
  ["包名不对", { ...raw, app: { ...raw.app, name: "../app.tar.gz" } }],
  ["SHA-256 不对", { ...raw, app: { ...raw.app, sha256: "z".repeat(64) } }],
  ["size 不是数字", { ...raw, full: { ...raw.full, size: "456" } }],
] as const;
for (const [reason, value] of invalid) {
  test(`拒绝 manifest：${reason}`, () =>
    assert.equal(readManifest(value), undefined));
}

const local = { electron: raw.electron, shell: null };
const shell = "a".repeat(64);
test("清单指纹转小写，有字段但无效时拒绝整份", () => {
  assert.deepEqual(readManifest({ ...raw, shell: shell.toUpperCase() }), {
    ...raw,
    shell,
  });
  for (const value of [null, 123, "", shell.slice(1), "g".repeat(64)])
    assert.equal(readManifest({ ...raw, shell: value }), undefined);
});

test("两边都有指纹，只按指纹判断外壳", () => {
  const manifest = { ...raw, shell };
  assert.equal(
    pickPatch(release, manifest, { electron: undefined, shell })?.name,
    raw.app.name,
  );
  assert.equal(
    pickPatch(release, manifest, { ...local, shell: "b".repeat(64) }),
    undefined,
  );
});

test("旧安装或旧发布缺一边指纹，按 Electron 判断", () => {
  for (const [manifest, installed] of [
    [raw, { ...local, shell }],
    [{ ...raw, shell }, local],
  ] as const) {
    assert.equal(pickPatch(release, manifest, installed)?.name, raw.app.name);
    assert.equal(
      pickPatch(release, manifest, { ...installed, electron: "1.0.0" }),
      undefined,
    );
  }
});

test("Electron 版本相同且有小包时选小包", () => {
  assert.equal(pickPatch(release, raw, local)?.name, raw.app.name);
});

test("Electron 版本不同或没有 Electron 时退回整包", () => {
  assert.equal(
    pickPatch(release, raw, { ...local, electron: "45.4.0" }),
    undefined,
  );
  assert.equal(
    pickPatch(release, raw, { ...local, electron: undefined }),
    undefined,
  );
});

test("无 manifest 时退回整包", () => {
  assert.equal(pickPatch(release, undefined, local), undefined);
});

test("manifest 所列小包缺失时退回整包", () => {
  assert.equal(pickPatch({ ...release, assets: [] }, raw, local), undefined);
});
