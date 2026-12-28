import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatItem, ToolItem } from "../../../../server/src/contract/chat/fold.ts";
import type { FormField } from "../../../../server/src/contract/chat/form.ts";
import {
  blocksSource,
  chatPanelId,
  configPills,
  configWords,
  DIFF_GAP,
  diffLines,
  diffStat,
  draftValue,
  duration,
  formAnswer,
  formProblems,
  formSummary,
  isChatPanelId,
  keepFollowing,
  longMessage,
  NEAR_BOTTOM,
  percent,
  permLabel,
  pinnedPlan,
  plainWhileFlooding,
  planProgress,
  relativeTime,
  relPath,
  replyEnds,
  savedChatPanels,
  sessionIdFromPanel,
  showsNote,
  statOf,
  stripRoot,
  tokens,
  toolsSummary,
  turnBusy,
  waitingToolIds,
} from "./chat-panels.ts";

test("面板 id：chat:<对话 id>，空 id 不算", () => {
  assert.equal(chatPanelId("s1"), "chat:s1");
  assert.equal(isChatPanelId("chat:"), false);
  assert.equal(isChatPanelId("home"), false);
  assert.equal(sessionIdFromPanel("chat:s1"), "s1");
  assert.equal(sessionIdFromPanel("home"), undefined);
  assert.deepEqual(savedChatPanels({ panels: { home: {}, "chat:a": {}, "chat:": {} } }), ["chat:a"]);
  assert.deepEqual(savedChatPanels({ panels: [] }), []);
  assert.deepEqual(savedChatPanels(null), []);
});

test("相对时间和用时：不到一秒的用时不显示", () => {
  const now = 10 * 86_400_000;
  assert.deepEqual(relativeTime(now - 30_000, now), { key: "justNow", count: 0 });
  assert.deepEqual(relativeTime(now - 5 * 60_000, now), { key: "minutes", count: 5 });
  assert.deepEqual(relativeTime(now - 3 * 3_600_000, now), { key: "hours", count: 3 });
  assert.deepEqual(relativeTime(now - 2 * 86_400_000, now), { key: "days", count: 2 });
  assert.deepEqual(relativeTime(now + 1000, now), { key: "justNow", count: 0 });
  assert.equal(duration(400), undefined);
  assert.deepEqual(duration(47_000), { minutes: 0, seconds: 47 });
  assert.deepEqual(duration(65_400), { minutes: 1, seconds: 5 });
});

test("相对路径：项目里的去掉前缀，项目外的原样", () => {
  assert.equal(relPath("/a/b/src/x.ts", "/a/b"), "src/x.ts");
  assert.equal(relPath("/a/b/src/x.ts", "/a/b/"), "src/x.ts");
  assert.equal(relPath("/a/bc/x.ts", "/a/b"), "/a/bc/x.ts");
  assert.equal(relPath("/a/x.ts", undefined), "/a/x.ts");
  assert.equal(stripRoot("Read '/a/b/x.ts' and /a/b/y", "/a/b"), "Read 'x.ts' and y");
  assert.equal(stripRoot("cd /a/bc", "/a/b"), "cd /a/bc");
  assert.equal(stripRoot("x", undefined), "x");
});

test("改动行数：只算中间变了的；新建的全算新增", () => {
  assert.deepEqual(diffStat("a\nb\nc", "a\nB\nc"), { added: 1, removed: 1 });
  assert.deepEqual(diffStat("a\nb", "a\nb\nc\nd"), { added: 2, removed: 0 });
  assert.deepEqual(diffStat(null, "x\ny"), { added: 2, removed: 0 });
  assert.deepEqual(diffStat("same", "same"), { added: 0, removed: 0 });
  assert.deepEqual(diffStat("a\na", "a\na\na"), { added: 1, removed: 0 }, "前后相同的部分不重算");
});

const tool = (over: Partial<ToolItem>): ToolItem => ({
  id: "t",
  title: "",
  toolKind: "execute",
  status: "completed",
  output: "",
  paths: [],
  diffs: [],
  start: 0,
  ...over,
});

test("工具组摘要：种类、正在跑的、失败数、改动", () => {
  const s = toolsSummary([
    tool({ id: "a", exit: 0 }),
    tool({ id: "b", exit: 2 }),
    tool({ id: "c", status: "in_progress", title: "npm test" }),
  ]);
  assert.deepEqual([s.label, s.count, s.current?.title, s.failed], ["commands", 3, "npm test", 1]);
  assert.equal(toolsSummary([tool({ toolKind: "read" }), tool({ toolKind: "search" })]).label, "reads");
  const two = toolsSummary([tool({ status: "pending", title: "a" }), tool({ status: "in_progress", title: "b" })]);
  assert.equal(two.current?.title, "b", "正在跑的取最后一条");
  const stopped = toolsSummary([
    tool({ status: "in_progress", title: "a", end: 9 }),
    tool({ status: "pending", title: "b" }),
  ]);
  assert.equal(stopped.current?.title, "b", "一轮结束时记了结束时间的不算在跑");
  assert.equal(toolsSummary([tool({ status: "pending", end: 9 })]).current, undefined);
  const edit = toolsSummary([
    tool({ toolKind: "edit", diffs: [{ path: "a", old: "x", new: "y\nz" }] }),
    tool({ toolKind: "edit", status: "failed", diffs: [{ path: "a", old: null, new: "q" }] }),
  ]);
  assert.deepEqual(
    [edit.label, edit.files, edit.added, edit.removed, edit.failed, edit.current],
    ["tools", 1, 3, 1, 1, undefined],
  );
});

/** 假的翻译：键原样包一层，看得出走没走词条 */
const tr = (key: string) => `<${key}>`;

test("配置胶囊：模型、模式、思考在前；别的带名字", () => {
  const opt = (id: string, category: string | undefined, value: string) => ({
    id,
    name: id.toUpperCase(),
    value,
    choices: [{ value, name: `${value}!` }],
    ...(category ? { category } : {}),
  });
  const words = configWords(tr);
  const pills = configPills([opt("fast", "speed", "off"), opt("m", "model", "g"), opt("x", undefined, "v")], words);
  assert.deepEqual(
    pills.map((p) => p.label),
    ["g!", "FAST · off!", "X · v!"],
  );
  assert.deepEqual(
    pills.map((p) => p.extra),
    [false, true, true],
    "不认识的配置收进「更多设置」",
  );
  assert.equal(configPills([opt("e", "thought_level", "high")], words)[0]?.extra, false, "推理强度留在外面");
  assert.equal(
    configPills([{ id: "a", name: "A", value: "gone", choices: [], category: "mode" }], words)[0]?.label,
    "gone",
  );
  assert.deepEqual(
    configPills([opt("t", "toString", "z"), opt("m", "mode", "y")], words).map((p) => p.label),
    ["y!", "T · z!"],
    "原型上的名字不当成认识的类",
  );
  const e = opt("e", "thought_level", "high");
  const effort = configPills([e], words)[0];
  assert.equal(effort?.label, words.value(e, "high"));
  assert.equal(effort?.prefix, words.name(e), "推理强度前面带名字");
  assert.equal(configPills([opt("m", "model", "g")], words)[0]?.prefix, undefined, "模型名不带");
});

test("配置项的名字和取值：认识的按词条翻，模型名和不认识的照 agent 原文", () => {
  const w = configWords(tr);
  const o = (category: string | undefined, value: string) => ({
    id: "id",
    name: "Agent Name",
    value,
    choices: [{ value, name: "Agent Value" }],
    ...(category ? { category } : {}),
  });
  assert.equal(w.name(o("mode", "x")), "<chat:config.mode>");
  assert.equal(w.name(o("thought_level", "x")), "<chat:config.thought_level>");
  assert.equal(w.name(o("model", "x")), "<chat:config.model>");
  assert.equal(w.name(o("speed", "x")), "Agent Name");
  assert.equal(w.name(o(undefined, "x")), "Agent Name");
  assert.equal(w.name(o("toString", "x")), "Agent Name", "原型上的名字不算认识");
  assert.equal(w.value(o("mode", "read-only"), "read-only"), "<chat:config.value.read-only>");
  assert.equal(w.value(o("thought_level", "high"), "high"), "<chat:config.value.high>");
  assert.equal(w.value(o("model", "high"), "high"), "Agent Value", "模型名不翻");
  assert.equal(w.value(o("mode", "agent-full-access"), "agent-full-access"), "<chat:config.value.agent-full-access>");
  assert.equal(w.value(o("speed", "agent"), "agent"), "Agent Value", "别的类里同名的值不翻");
  assert.equal(w.value(o("mode", "default"), "default"), "Agent Value", "不认识的模式照原文");
  assert.equal(w.value(o("mode", "x"), "gone"), "gone", "选项里没有就显示值本身");
});

test("用量：紧凑数字和百分比", () => {
  assert.deepEqual(
    [tokens(500), tokens(32_400), tokens(200_000), tokens(1_250_000), tokens(-3)],
    ["500", "32.4k", "200k", "1.3M", "0"],
  );
  assert.deepEqual([percent(50, 200), percent(300, 200), percent(1, 0)], [25, 100, 0]);
});

const field = (over: Partial<FormField> & Pick<FormField, "name" | "type">): FormField => ({
  title: over.name,
  required: false,
  options: [],
  ...over,
});
const opts = (...v: string[]) => v.map((value) => ({ value, label: value.toUpperCase() }));

test("表单：默认值、必填、范围；数字提交时才换；补充文字只在该露时带上", () => {
  const lang = field({
    name: "lang",
    type: "single",
    required: true,
    options: opts("ts", "go", "none"),
    other: "lang_note",
    otherOption: "none",
  });
  const note = field({ name: "lang_note", type: "text", noteFor: "lang" });
  const os = field({ name: "os", type: "multi", options: opts("mac", "win", "linux"), max: 2, default: ["mac"] });
  const n = field({ name: "n", type: "number", min: 1, max: 9 });
  const ok = field({ name: "ok", type: "boolean" });
  const fields = [lang, note, os, n, ok];
  assert.equal(formAnswer(fields, {}), undefined, "必填没填");
  assert.deepEqual(formAnswer(fields, { lang: "ts", lang_note: "忽略" }), { lang: "ts", os: ["mac"], ok: false });
  assert.equal(showsNote(lang, { lang: "ts" }), false);
  assert.equal(showsNote(lang, { lang: "none" }), true);
  assert.deepEqual(formAnswer(fields, { lang: "none", lang_note: " Rust ", n: " 3 " }), {
    lang: "none",
    lang_note: "Rust",
    os: ["mac"],
    n: 3,
    ok: false,
  });
  assert.equal(formAnswer(fields, { lang: "ts", n: "12" }), undefined, "超出范围");
  assert.equal(formAnswer(fields, { lang: "ts", n: "x" }), undefined, "不是数字");
  assert.equal(formAnswer([field({ name: "m", type: "number" })], { m: "x" }), undefined, "没有范围也得是数字");
  assert.equal(formAnswer(fields, { lang: "ts", os: ["mac", "win", "linux"] }), undefined, "多选超过上限");
  assert.deepEqual(draftValue(field({ name: "d", type: "number", default: 5 }), {}), "5");
  assert.equal(showsNote(field({ name: "q", type: "single", other: "q_other" }), {}), true, "agy 的补充一直能填");
  const text = field({ name: "t", type: "text", max: 3 });
  assert.equal(formAnswer([text], { t: "abcd" }), undefined);
  assert.deepEqual(formAnswer([text], { t: "  " }), {});
});

test("表单摘要：选项写名字，多选用顿号，开关写是否，密码遮住，补充接在后面", () => {
  const fields = [
    field({ name: "lang", type: "single", options: opts("ts"), other: "lang_note" }),
    field({ name: "lang_note", type: "text", noteFor: "lang" }),
    field({ name: "os", type: "multi", options: opts("mac", "win") }),
    field({ name: "ok", type: "boolean", title: "继续" }),
    field({ name: "pw", type: "text", secret: true }),
  ];
  assert.equal(
    formSummary(
      fields,
      { lang: "ts", lang_note: "新项目", os: ["mac", "win"], ok: true, pw: "x" },
      { yes: "是", no: "否", sep: "、" },
    ),
    "TS · 新项目 · MAC、WIN · 继续 是 · ••••",
  );
  assert.equal(formSummary(fields, undefined, { yes: "是", no: "否", sep: "、" }), "");
});

test("跟着底：到底就跟；主人往上翻才松开；内容在长、拉到底晚到的滚动事件不松开", () => {
  const box = (scrollTop: number, scrollHeight = 2000, clientHeight = 500) => ({
    scrollTop,
    scrollHeight,
    clientHeight,
  });
  assert.equal(keepFollowing(false, 0, box(1500)), true, "到底了");
  assert.equal(keepFollowing(false, 0, box(1500 - NEAR_BOTTOM + 1)), true, "差一点也算到底");
  assert.equal(keepFollowing(false, 0, box(1500 - NEAR_BOTTOM)), false, "差满一截就不算");
  assert.equal(keepFollowing(true, 1500, box(1200)), false, "往上翻走了");
  assert.equal(keepFollowing(true, 1500, box(1500, 2600)), true, "没动，内容长高了：照旧跟着");
  assert.equal(keepFollowing(true, 1200, box(1300, 2600)), true, "往下走但还没到底：照旧跟着");
  assert.equal(keepFollowing(false, 1200, box(1300, 2600)), false, "没跟着的往下走一点也不跟");
  assert.equal(keepFollowing(false, 300, box(0, 400)), true, "收起后一屏放得下：回到底上");
  assert.equal(
    keepFollowing(true, 1500, box(1470, 2060), { layoutShrinking: true }),
    true,
    "流式输出时收起折叠卡把 scrollTop 夹小后新内容又撑长：不误判为主人往上翻",
  );
  assert.equal(
    keepFollowing(false, 1500, box(1470, 2060), { layoutShrinking: true }),
    false,
    "原本没跟着底的，收起期间不误吸到底",
  );
  assert.equal(
    keepFollowing(true, 1500, box(1470, 2060), { layoutShrinking: true, userScrollUp: true }),
    false,
    "收起期间主人真往上滚了：立刻松开跟底",
  );
});

test("权限按钮的字：按种类翻；同一种有两个时用 agent 的原话分开", () => {
  const t = ((key: string) => `T(${key})`) as Parameters<typeof permLabel>[2];
  const once = { kind: "allow_once", name: "Yes" };
  const a = { kind: "allow_always", name: "Always for this file" };
  const b = { kind: "allow_always", name: "Always for this folder" };
  assert.equal(permLabel(once, [once, a], t), "T(chat:perm.allow_once)");
  assert.equal(permLabel(a, [once, a], t), "T(chat:perm.allow_always)");
  assert.equal(permLabel(a, [once, a, b], t), "Always for this file");
  assert.equal(permLabel(b, [once, a, b], t), "Always for this folder");
});

test("在不在跑以服务端状态为准：记录里没收尾不算；在等答复算；启动时看记录", () => {
  assert.equal(turnBusy("running", false), true);
  assert.equal(turnBusy("waiting", false), true, "等主人答复也是这一轮还没完");
  assert.equal(turnBusy("ready", true), false, "记录里没收尾，但进程已经不在跑");
  assert.equal(turnBusy("idle", true), false);
  assert.equal(turnBusy("error", true), false);
  assert.equal(turnBusy("starting", true), true, "发了话正在起进程");
  assert.equal(turnBusy("starting", false), false, "刚新建、还没说话");
});

test("钉住的计划：只在这一轮还在跑、这一轮发过计划时；空计划、指错的不钉", () => {
  const plan: ChatItem = {
    kind: "plan",
    key: "e3",
    entries: [
      { content: "读代码", status: "completed" },
      { content: "改", status: "in_progress" },
    ],
  };
  const items: ChatItem[] = [{ kind: "user", key: "e1", text: "a", t: 0 }, plan];
  assert.equal(pinnedPlan({ items, plan: 1 }, true), plan);
  assert.equal(pinnedPlan({ items, plan: 1 }, false), undefined, "一轮结束：收回对话里");
  assert.equal(pinnedPlan({ items }, true), undefined, "这一轮没发计划（上一轮的不算）");
  assert.equal(pinnedPlan({ items, plan: 0 }, true), undefined, "指到的不是计划");
  assert.equal(pinnedPlan(undefined, true), undefined);
  const empty: ChatItem[] = [{ kind: "plan", key: "e1", entries: [] }];
  assert.equal(pinnedPlan({ items: empty, plan: 0 }, true), undefined, "空计划不占位置");
});

test("计划进度：做完几项；眼下这项先取正在做的，没有就取第一项没做完的", () => {
  const e = (content: string, status: "pending" | "in_progress" | "completed") => ({ content, status });
  assert.deepEqual(planProgress([e("a", "completed"), e("b", "pending"), e("c", "in_progress")]), {
    done: 1,
    total: 3,
    current: e("c", "in_progress"),
  });
  assert.equal(planProgress([e("a", "completed"), e("b", "pending")]).current?.content, "b");
  assert.equal(planProgress([e("a", "completed")]).current, undefined, "都做完了");
  assert.deepEqual(planProgress([]), { done: 0, total: 0, current: undefined });
});

test("改动行数记住算过的：同一处改动只切一次字符串，不同的各算各的", () => {
  let reads = 0;
  const diff = {
    old: "a\nb\nc",
    get new() {
      reads++;
      return "a\nB\nc\nd";
    },
  };
  // 逐行对齐着数：改了一行（−1 +1）、末尾多一行（+1）。以前只去公共前后缀，会数成 +3 −2
  assert.deepEqual(statOf(diff), { added: 2, removed: 1 });
  assert.deepEqual(statOf(diff), { added: 2, removed: 1 });
  assert.equal(reads, 1);
  assert.deepEqual(statOf({ old: null, new: "x\ny" }), { added: 2, removed: 0 });
});

test("diffLines 只露改了的一段，前后带几行原样的", () => {
  const old = ["1", "2", "3", "4", "5", "6", "7", "8"].join("\n");
  const neu = ["1", "2", "3", "4", "X", "6", "7", "8"].join("\n");
  assert.deepEqual(diffLines(old, neu, 2), {
    start: 3,
    lines: ["3", "4", "5", "X", "6", "7"],
    kinds: ["ctx", "ctx", "del", "add", "ctx", "ctx"],
  });
  // 新文件：整份都是新加的
  assert.deepEqual(diffLines(null, "a\nb"), { start: 1, lines: ["a", "b"], kinds: ["add", "add"] });
  // 只在末尾加行：前面带 context 行，后面没有
  assert.deepEqual(diffLines("a\nb", "a\nb\nc", 1), { start: 2, lines: ["b", "c"], kinds: ["ctx", "add"] });
  // 末尾的换行不多出一行空的
  assert.deepEqual(diffLines("a\n", "b\n"), { start: 1, lines: ["a", "b"], kinds: ["del", "add"] });
});

test("waitingToolIds 只认还没答的权限卡带的工具；交给上级答的标成等上级", () => {
  const ask = (id: string, state: "pending" | "answered", toolId?: string, routed?: true) =>
    ({
      kind: "ask",
      key: id,
      id,
      state,
      routed,
      ask: { kind: "permission", title: "t", options: [], toolId },
    }) as ChatItem;
  const ids = waitingToolIds([
    ask("a", "pending", "t1"),
    ask("b", "answered", "t2"),
    ask("c", "pending"),
    ask("d", "pending", "t4", true),
  ]);
  assert.deepEqual(
    [...ids],
    [
      ["t1", "owner"],
      ["t4", "lead"],
    ],
  );
});

test("longMessage：超过 12 行或 900 字算长", () => {
  assert.deepEqual(longMessage("一行"), { lines: 1, long: false });
  assert.equal(longMessage(Array.from({ length: 12 }, () => "x").join("\n")).long, false);
  assert.deepEqual(longMessage(Array.from({ length: 13 }, () => "x").join("\n")), { lines: 13, long: true });
  assert.equal(longMessage("字".repeat(901)).long, true);
});

test("replyEnds：引导进这一轮的那句不算新的一问，它前面的正文不就此算说完", () => {
  const items = [
    { kind: "user", key: "u1", text: "第一问" },
    { kind: "text", key: "a" },
    { kind: "user", key: "s", text: "顺便", steer: true as const },
    { kind: "text", key: "b" },
  ];
  const ends = replyEnds(items, false);
  assert.deepEqual([...ends.keys()], ["b"]);
  assert.equal(ends.get("b")?.text, "第一问");
  // 引导之后没再说话就收场的：最后一段仍是它前面那段
  assert.deepEqual([...replyEnds(items.slice(0, 3), false).keys()], ["a"]);
});

test("replyEnds：每轮最后一段正文；还在跑的那一轮不算", () => {
  const items = [
    { kind: "user", key: "u1", text: "第一问" },
    { kind: "text", key: "a" },
    { kind: "tools", key: "t" },
    { kind: "text", key: "b" },
    { kind: "user", key: "u2", text: "第二问" },
    { kind: "text", key: "c" },
  ];
  assert.deepEqual([...replyEnds(items, false).keys()], ["b", "c"]);
  assert.deepEqual([...replyEnds(items, true).keys()], ["b"]);
  // 「重试」发的是这一轮主人问的原话，不是别一轮的
  assert.deepEqual(
    [...replyEnds(items, false).values()].map((q) => q?.text),
    ["第一问", "第二问"],
  );
  assert.deepEqual(
    [
      ...replyEnds(
        [
          { kind: "user", key: "u" },
          { kind: "tools", key: "t" },
        ],
        false,
      ),
    ],
    [],
  );
});

test("blocksSource：块之间空一行，去掉块尾空白", () => {
  assert.equal(blocksSource(["# 标题\n", "正文\n\n", "", "```ts\nx\n```\n"]), "# 标题\n\n正文\n\n```ts\nx\n```");
});

test("一个文件改了头尾两处：行数只算真改的，改动视图分成两段、中间没动的收成一行", () => {
  const old = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`);
  const neu = [...old];
  neu[1] = "HEAD changed";
  neu[97] = "TAIL changed";
  assert.deepEqual(diffStat(old.join("\n"), neu.join("\n")), { added: 2, removed: 2 });
  const d = diffLines(old.join("\n"), neu.join("\n"), 2);
  assert.equal(d.start, 1);
  assert.deepEqual(d.lines, [
    "line 1",
    "line 2",
    "HEAD changed",
    "line 3",
    "line 4",
    DIFF_GAP,
    "line 96",
    "line 97",
    "line 98",
    "TAIL changed",
    "line 99",
    "line 100",
  ]);
  assert.deepEqual(d.kinds, ["ctx", "del", "add", "ctx", "ctx", "ctx", "ctx", "ctx", "del", "add", "ctx", "ctx"]);
  assert.equal(d.lines.length, d.kinds.length);
  // 两处改动挨得近：中间不收
  const near = [...old];
  near[1] = "A";
  near[5] = "B";
  assert.ok(!diffLines(old.join("\n"), near.join("\n"), 2).lines.includes(DIFF_GAP));
});

test("表单交不了的原因：必填没填、不是数字、超范围各一条，和能不能提交判的是同一套", () => {
  const f = (over: Partial<FormField>): FormField => ({
    name: "q",
    title: "Q",
    type: "text",
    required: false,
    options: [],
    ...over,
  });
  const fields = [
    f({ name: "name", title: "Name", required: true }),
    f({ name: "port", title: "Port", type: "number", min: 1, max: 65535 }),
    f({ name: "tags", title: "Tags", type: "multi", min: 2, options: [] }),
    f({ name: "skip", title: "Skip" }),
  ];
  assert.deepEqual(formProblems(fields, {}), [{ name: "name", title: "Name", kind: "required" }]);
  assert.equal(formAnswer(fields, {}), undefined);
  const bad = { name: "x", port: "70000", tags: ["a"] };
  assert.deepEqual(
    formProblems(fields, bad).map((p) => [p.name, p.kind, p.n]),
    [
      ["port", "max", 65535],
      ["tags", "min", 2],
    ],
  );
  assert.equal(formAnswer(fields, bad), undefined);
  assert.deepEqual(
    formProblems(fields, { name: "x", port: "abc" }).map((p) => p.kind),
    ["number"],
  );
  const good = { name: "x", port: "8080", tags: ["a", "b"] };
  assert.deepEqual(formProblems(fields, good), []);
  assert.ok(formAnswer(fields, good), "没有问题时就交得了");
});

test("跑着的命令输出长到被截头了：按纯文本画、去掉颜色控制符；没截头的、跑完的照原样", () => {
  const colored = "\u001b[32mok\u001b[0m 12 tests\n\u001b[1;31mFAIL\u001b[0m x";
  assert.equal(plainWhileFlooding(colored, true), undefined, "没被截头：照常上色");
  assert.equal(plainWhileFlooding(`…${colored}`, false), undefined, "跑完了：照常上色");
  assert.equal(plainWhileFlooding(`…${colored}`, true), "…ok 12 tests\nFAIL x");
});
