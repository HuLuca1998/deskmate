/**
 * 假 agent 的「memo」场景（adr-028）：三次 MCP 调用，照 codex 的写法报（kind execute + rawInput.server/tool，
 * 收尾那条只带 rawOutput { result, error }）。查记忆回结构化结果、存记忆、读说明回 Markdown。
 * 存记忆那次的网关记录和回执由无头入口按 MEMO_SAVE 补上（headless/index.ts）。演示数据，不进词条。
 */

/** 存记忆那次调用：无头入口照这个记一条网关记录，参数要一模一样才配得上 */
export const MEMO_SAVE = {
  tool: "memo__memory_save",
  args: {
    title: "Check unmerged branches before release",
    body: "Before merging to main or releasing, list branches ahead of main and confirm each one.",
    tags: ["release"],
  },
} as const;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function memoScene(
  update: (u: Record<string, unknown>) => Promise<void>,
): Promise<void> {
  const mcp = async (
    id: string,
    tool: string,
    args: Record<string, unknown>,
    result: Record<string, unknown>,
  ) => {
    await update({
      sessionUpdate: "tool_call",
      toolCallId: id,
      title: `deskmate: ${tool}`,
      kind: "execute",
      status: "in_progress",
      rawInput: { server: "deskmate", tool, arguments: args },
    });
    await wait(300);
    await update({
      sessionUpdate: "tool_call_update",
      toolCallId: id,
      status: "completed",
      rawOutput: { result, error: null },
    });
  };
  await mcp(
    "mcp-0",
    "memo__memory_search",
    { query: "release" },
    {
      content: [{ type: "text", text: "2 memories" }],
      structuredContent: {
        hits: [
          { id: "m-3k9a2x", title: "Never quit the installed app", score: 4.2 },
          {
            id: "m-a12b3c",
            title: "Releases are started by the owner",
            score: 2.9,
          },
        ],
        facets: { release: 2, dev: 1 },
      },
    },
  );
  await mcp(
    "mcp-1",
    MEMO_SAVE.tool,
    { ...MEMO_SAVE.args },
    {
      content: [{ type: "text", text: "Saved m-7q2w8e rev 1." }],
    },
  );
  await mcp(
    "mcp-2",
    "memo__memory_get",
    { ids: ["m-3k9a2x"] },
    {
      content: [
        {
          type: "text",
          text: "## Never quit the installed app\n\nStop only the dev processes, **never** `pkill`.\n\n- Why: it would quit the owner's app\n- How: `make dev-stop`",
        },
      ],
    },
  );
  await update({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "Saved the release checklist to memory." },
  });
}
