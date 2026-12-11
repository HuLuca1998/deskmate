import { arr, type Out, obj, opt, str } from "./shape.ts";

/**
 * 网页里选文件夹（product.md 第 117 条：web 端和客户端一致）：客户端有系统的选文件夹框，浏览器里没有，
 * 所以由服务端把这台电脑上的文件夹一层层列出来，界面自己画一个选的地方。只列文件夹，不列文件。
 */
const folder = obj({ name: str(1000), path: str(4096) });
const listing = obj({
  /** 现在列的是哪个文件夹（绝对路径） */
  path: str(4096),
  /** 上一层；已经到顶了就没有 */
  parent: opt(str(4096)),
  /** 主人的个人目录：界面给一个「回到个人目录」 */
  home: str(4096),
  /** 下面的文件夹，按名字排好；隐藏的（点开头）不列 */
  folders: (v: unknown) => arr(folder, 2000)(v) ?? [],
  /** 太多了没列全 */
  truncated: opt((v: unknown) => (v === true ? true : undefined)),
});
export type FolderListing = Out<typeof listing>;
export const readFolderListing = listing;
