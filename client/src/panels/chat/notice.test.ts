import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanSessionTitle, parseNotice } from "./notice.ts";

test("cleanSessionTitle 剥离信封前缀并在截断时退回 step / latest / role", () => {
  assert.equal(cleanSessionTitle("Refactor the billing module"), "Refactor the billing module");
  assert.equal(
    cleanSessionTitle("[Deskmate notice #a27fb164] From your lead agent (session 1a1e4fd9-0ca0-4c69-992", {
      step: "Map the current billing flow",
      role: "explorer",
    }),
    "Map the current billing flow",
  );
  assert.equal(
    cleanSessionTitle("[Deskmate notice #a27fb164] From your lead agent (session 123", {
      role: "reviewer",
    }),
    "reviewer",
  );
  assert.equal(
    cleanSessionTitle("[Deskmate notice #a27fb164] From your lead agent (session 123): Fix tests"),
    "Fix tests",
  );
});

test("parseNotice 识别上级任务、下级唤醒、归档补评、目标续跑、预算用尽与空转拦截", () => {
  assert.deepEqual(
    parseNotice(
      "[Deskmate notice #ab12] From your lead agent (session s1), not typed by the owner:\n\nList entry points\nmore",
    ),
    { source: "lead", kind: "leadTask", preview: "List entry points" },
  );

  assert.deepEqual(
    parseNotice(
      "[Deskmate notice #ab12] Automated message from Deskmate, not typed by the owner. You were woken because of 3 event(s) from agents you started:\n[]",
    ),
    { source: "system", kind: "helperEvents", count: 3 },
  );

  assert.deepEqual(
    parseNotice(
      "[Deskmate notice #ab12] Automated message from Deskmate, not typed by the owner. This conversation is being archived. Action required now: call the agents__rate tool once.",
    ),
    { source: "system", kind: "ratePrompt" },
  );

  assert.deepEqual(
    parseNotice(
      "[Deskmate notice #ab12] Automated message from Deskmate, not typed by the owner. Your last turn was stopped because it used a built-in sub-agent.",
    ),
    { source: "system", kind: "nativeBlocked" },
  );

  assert.deepEqual(
    parseNotice(
      "[Deskmate notice #ab12] Automated message from Deskmate, not typed by the owner. The goal the owner set for this conversation is not achieved yet; continue working toward it.",
    ),
    { source: "system", kind: "goalContinue" },
  );

  assert.deepEqual(
    parseNotice(
      "[Deskmate notice #ab12] Automated message from Deskmate, not typed by the owner. The budget for the owner's goal is used up, so do not start new substantive work.",
    ),
    { source: "system", kind: "goalWrapUp" },
  );

  assert.deepEqual(parseNotice("Deskmate stopped this turn after the same call failed 4 times."), {
    source: "system",
    kind: "spinStopped",
  });

  assert.deepEqual(parseNotice("This session was archived; worktree cleaned up."), {
    source: "system",
    kind: "archived",
  });

  assert.deepEqual(parseNotice("[Deskmate notice #xy] Custom line\nsecond", "s0"), {
    source: "lead",
    kind: "generic",
    preview: "Custom line",
  });
});
