import * as acp from "@agentclientprotocol/sdk";

/**
 * 假 agent 认 codex 的插话（`_session/steering`，agents/codex.ts 的 steerMethod）：一轮进行中收下一句。
 * 不是标准 ACP，自定义方法登记时要自己给一个参数解析器，所以三样一起交：`.onRequest(...steering(take))`。
 * take 回真值算收下了；回假值当这家不会（方法不存在），和没登记一样。say 是在那个会话里回一句正文
 */
export function steering(
  take: (said: string, say: (text: string) => Promise<void>) => unknown,
): [never, never, never] {
  const handler = async (ctx: {
    params: { sessionId: string; prompt: { type: string; text?: string }[] };
    client: { notify(method: unknown, params: unknown): Promise<void> };
  }) => {
    const said = ctx.params.prompt.map((b) => b.text ?? `[${b.type}]`);
    const say = (text: string) =>
      ctx.client.notify(acp.methods.client.session.update, {
        sessionId: ctx.params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text },
        },
      });
    if (!(await take(said.join(""), say)))
      throw acp.RequestError.methodNotFound("_session/steering");
    return { outcome: "injected" };
  };
  return ["_session/steering", (v: unknown) => v, handler] as never;
}
