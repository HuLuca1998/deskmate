import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readMediaAction } from "../../contract/media.ts";
import type { Handler } from "../../http/router.ts";
import type { MediaService } from "./service.ts";

/** 主人这一侧（系统播放器组件、命令行）读正在播放、控制播放；插件经 ctx.media 走 plugins/plugin-api.ts */
export const mediaApi = (service: MediaService) => ({
  getNowPlaying: (() => service.state()) satisfies Handler,
  controlMedia: (({ body }) => {
    const action = readMediaAction(body);
    if (!action) throw new ApiError(ERRORS.invalid, { field: "action" });
    return service.control(action);
  }) satisfies Handler,
});
