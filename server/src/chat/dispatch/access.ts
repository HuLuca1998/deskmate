import type { ToolKind } from "../../contract/chat/events.ts";

/**
 * 权限档的高低（adr-026 §3.5）：各家的模式名字不一样，适配把自己的模式换成这四档里的一档，
 * 内核只比这四档。说的是「不问主人就能做到哪一步」：
 * ask 什么都要问；edit 改项目里的文件不用问；auto 改文件、跑平常的命令不用问，危险的才问；full 全都不问。
 */
export const ACCESS = ["ask", "edit", "auto", "full"] as const;
export type Access = (typeof ACCESS)[number];

const rank = (a: Access) => ACCESS.indexOf(a);

/** 这一档够不够 need 那一档 */
export const covers = (have: Access, need: Access): boolean =>
  rank(have) >= rank(need);

/**
 * 从配置项里读出现在的权限档：找类别是 mode 的那一项，交给这家的适配换算。
 * 没有这一项、适配没写、认不出这个模式，都按最低一档（宁可多问主人一次）
 */
export function accessOf(
  config: readonly { id: string; category?: string; value: string }[],
  read?: (mode: string) => Access | undefined,
): Access {
  const mode = config.find((o) => o.category === "mode" || o.id === "mode");
  return (mode && read?.(mode.value)) || "ask";
}

/**
 * 放行这一类动作，放行的人自己至少要在哪一档；不用核的（只是想一想）回 undefined。
 * - 改、删、挪文件：edit；跑命令、上网、换模式、说不清的：auto。
 * - 读、搜：auto。下级平常读项目里的文件不用问；它来问，说明这次读超出了平常的范围（项目外的文件，
 *   比如 ~/.ssh、~/.aws 下的）。自己要读这种文件都得问主人的上级（ask、edit 档）不能替它点头——
 *   权限只能逐级收窄；种类还是下级 agent 自己报的。
 * - 请求的人自己那一档本来就够、它还来问：说明这一件超出了平常的范围（项目外的文件、被判成危险的命令），要 full。
 */
export function needed(
  kind: ToolKind | undefined,
  asker: Access,
): Access | undefined {
  if (kind === "think") return undefined;
  if (kind === "read" || kind === "search") return "auto";
  const base: Access =
    kind === "edit" || kind === "delete" || kind === "move" ? "edit" : "auto";
  return covers(asker, base) ? "full" : base;
}

/**
 * 下级的权限档只能逐级收窄（adr-026 §3.1）：下级要用的模式比上级现在的档高、或者认不出是哪一档的，
 * 换成这家不超过上级那一档的最高模式；这家连那样的模式都没有，就去掉这一项、用它自己的默认。
 * 角色是 agent 自己能建的（agents__role_new），不压的话只读档的上级建一个「全都不问」的角色派出去，就绕过了主人设的权限。
 *
 * chosen 要传「下级实际会用的」：主人给这家设的默认值、被角色里写的盖掉之后的那一份——只压角色里明写的不够，
 * 角色不写模式时下级用的是主人给这家设的默认模式（可能是「全都不问」），或者 agent 自己的初始模式。
 * 所以两样里都没写模式时也要替它写上：不知道它自己默认哪一档，上级不是最高档就明写成上级那一档
 * （上级已经是最高档时不用写，哪一档都不比它高）。
 */
export function capChosen(
  chosen: Readonly<Record<string, string>>,
  lead: Access,
  read: ((mode: string) => Access | undefined) | undefined,
  modeFor: ((tier: Access) => string | undefined) | undefined,
): Record<string, string> {
  const mode = chosen.mode;
  if (mode === undefined && lead === "full") return { ...chosen };
  const tier = mode === undefined ? undefined : read?.(mode);
  if (tier && covers(lead, tier)) return { ...chosen };
  const { mode: _over, ...rest } = chosen;
  for (let i = rank(lead); i >= 0; i--) {
    const fit = modeFor?.(ACCESS[i] as Access);
    if (fit !== undefined) return { ...rest, mode: fit };
  }
  return rest;
}
