import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readAskAnswer } from "../../contract/chat/events.ts";
import type { Handler } from "../../http/router.ts";
import { idOf } from "../projects/api.ts";
import type { OwnerService } from "./service.ts";

/** 找主人（adr-017 §5）：列没答的、交答复；答复对不对得上请求由 service 查 */
const body = (raw: unknown): Record<string, unknown> =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};

export const ownerApi = (service: OwnerService) => ({
  ownerListRequests: (() => service.list()) satisfies Handler,
  ownerAnswerRequest: (({ body: raw }) => {
    const b = body(raw);
    const answer = readAskAnswer(b.answer);
    if (!answer) throw new ApiError(ERRORS.invalid, { field: "answer" });
    service.answer(idOf(b.id), answer);
    return service.list();
  }) satisfies Handler,
});
