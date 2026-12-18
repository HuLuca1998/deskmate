import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readAskAnswer } from "../../contract/chat/events.ts";
import { rec } from "../../http/input.ts";
import type { Handler } from "../../http/router.ts";
import { idOf } from "../projects/api.ts";
import type { OwnerService } from "./service.ts";

export const ownerApi = (service: OwnerService) => ({
  ownerListRequests: (() => service.list()) satisfies Handler,
  ownerAnswerRequest: (({ body: raw }) => {
    const b = rec(raw);
    const answer = readAskAnswer(b.answer);
    if (!answer) throw new ApiError(ERRORS.invalid, { field: "answer" });
    service.answer(idOf(b.id), answer);
    return service.list();
  }) satisfies Handler,
});
