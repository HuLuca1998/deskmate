/** 会话服务测试里假 agent 报的「模式」配置项（这个文件里没有测试；从 harness.test.ts 拆出来的） */
export const MODES = {
  id: "mode",
  name: "Mode",
  category: "mode",
  type: "select" as const,
  options: [
    { value: "ask", name: "Ask" },
    { value: "auto", name: "Auto" },
    // codex 的真模式名：护栏的测试靠它们定权限档（adr-026 §3.5）
    { value: "read-only", name: "Read-only" },
    { value: "agent", name: "Auto review" },
    { value: "agent-full-access", name: "Full access" },
  ],
};
