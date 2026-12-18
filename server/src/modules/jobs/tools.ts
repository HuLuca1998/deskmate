import type { KernelTool } from "../../chat/dispatch/tools.ts";
import { AGENT_IDS } from "../../contract/chat/views.ts";
import { TIERS } from "../../contract/jobs.ts";

/**
 * 两套工具（adr-036 §5、§6）：管理者挂载拿 jobs__*，管理者派出的子 agent 拿 task__*。
 * 说明写给模型看（英文）；task__* 的说明是 2026-12-18 实测过的原文。
 * 只读的标只读，其余标「无破坏性、不碰外部」：codex 不审查，agy 由适配按服务名自动放行（adr-016 补记）。
 */

const READ = { readOnlyHint: true, openWorldHint: false };
const LOCAL = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};
const s = (description: string, maxLength?: number) => ({
  type: "string",
  description,
  ...(maxLength ? { maxLength } : {}),
});
const n = (description: string) => ({ type: "number", description });
const b = (description: string) => ({ type: "boolean", description });
const strs = (description: string) => ({
  type: "array",
  items: { type: "string" },
  description,
});
const o = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
});
const job = s("Job id or your label for it");

export const J = {
  health: "jobs__health",
  catalog: "jobs__catalog",
  roleNew: "jobs__role_new",
  start: "jobs__start",
  list: "jobs__list",
  status: "jobs__status",
  events: "jobs__events",
  wait: "jobs__wait",
  send: "jobs__send",
  answer: "jobs__answer",
  cancel: "jobs__cancel",
  result: "jobs__result",
  rate: "jobs__rate",
  close: "jobs__close",
  trial: "jobs__trial",
} as const;

export const K = {
  brief: "task__brief",
  ask: "task__ask",
  tell: "task__tell",
  report: "task__report",
  service: "task__service",
  lease: "task__lease",
} as const;

const tool = (
  name: string,
  title: string,
  description: string,
  inputSchema: Record<string, unknown>,
  read = false,
): KernelTool => ({
  name,
  title: `Deskmate · ${title}`,
  description,
  inputSchema,
  annotations: read ? READ : LOCAL,
});

const PERMS = o({
  tier: {
    type: "string",
    enum: [...TIERS],
    description:
      "ask / edit / auto / full. Default auto (it can commit on its own). edit cannot commit for codex: pair it with commit=system",
  },
  write: strs(
    'Writable paths, relative to its workspace; absolute paths allowed. Default ["."]',
  ),
  network: b("Default true"),
  browser: b("Default false"),
  commit: {
    type: "string",
    enum: ["agent", "system", "no"],
    description:
      "agent: it commits itself (default). system: Deskmate commits its worktree at the end of each turn. no: never",
  },
  push: b("Default false"),
  deny_commands: strs(
    "Command patterns (glob, e.g. 'make up', 'gh *'); running one stops its turn",
  ),
});

const MANAGER: KernelTool[] = [
  tool(
    J.health,
    "Check before dispatching",
    "Check that you can dispatch now: each agent's install state and a real handshake (finds expired logins in under a second, costs nothing), machine load, running and queued jobs. Also returns `watch`: run that command as a background monitor (e.g. Claude Code's Monitor tool) to be woken by each event that needs you — one short line per event, with a sequence number. Call it once at the start.",
    o({
      probe: b(
        "Do a fresh handshake instead of using the result from the last minute",
      ),
    }),
    true,
  ),
  tool(
    J.catalog,
    "What can I use",
    "List helper roles (with how often each was used, how often it finished, average score, typical time), rule templates of this project, resource pools with free capacity, and runners. Reuse a role whose use_for fits; create one with jobs__role_new only if none fits.",
    o({}),
    true,
  ),
  tool(
    J.roleNew,
    "Design a helper role",
    "Create a helper role: which agent and model it runs on and its personality / way of working (description goes into its system prompt). Use `like` to clone an existing role with only the agent or model changed (for comparing models).",
    o(
      {
        name: s("Short name"),
        agent: { type: "string", enum: [...AGENT_IDS] },
        description: s("Personality and way of working, a few sentences"),
        use_for: strs("Kinds of task it is for"),
        options: {
          type: "object",
          description:
            'Agent settings by config id, e.g. {"model":"…","reasoning_effort":"high"}',
        },
        like: s("Code of an existing role to clone"),
      },
      ["name"],
    ),
  ),
  tool(
    J.start,
    "Dispatch a job",
    "Start one helper on one piece of work. Returns at once (state queued or starting) — it never waits for the work. You learn what you need through events (see jobs__health `watch`, or jobs__wait). Each job gets its own git worktree and branch by default, locked until the job is closed. Write the task as what to do; permissions, time limits and acceptance are fields, not prose.",
    o(
      {
        role: s("Role code (see jobs__catalog)"),
        task: s("What to do"),
        task_file: s("Or: path of a file holding the task"),
        label: s(
          "Your short name for it, unique among open jobs; starting the same label again returns the existing job",
        ),
        charter: o({
          goal: s(""),
          done_when: strs("Completion criteria, one per item"),
          scope: strs("Files or directories in scope"),
          decide: strs("Things it decides itself"),
          tell_after: strs("Things it does and tells you afterwards"),
          ask_first: strs("Things it must ask you about first"),
          language: { type: "string", enum: ["en", "zh"] },
        }),
        workspace: {
          type: "string",
          enum: ["own", "shared"],
          description:
            "own (default): a new git worktree from the project HEAD. shared: the project directory itself",
        },
        permissions: PERMS,
        limits: o({
          soft_s: n("Soft time limit in seconds; it is told to wrap up"),
          grace_s: n("Seconds it gets to wrap up before a hard stop"),
          min_work_s: n(
            "Hand-ins earlier than this are sent back to keep working",
          ),
        }),
        acceptance: o({
          checks: {
            type: "array",
            items: o(
              {
                name: s(""),
                cmd: s("Shell command run in its worktree; exit 0 passes"),
                on: s("Runner name to run it on"),
                baseline: b(
                  "Also run it on the base commit, to tell its regressions from pre-existing failures",
                ),
                timeout_s: n(""),
              },
              ["cmd"],
            ),
          },
          items: strs(
            "Ids that must each appear in its report with a status; done ones need existing evidence paths",
          ),
          require_commit: b("No uncommitted changes allowed at hand-in"),
          auto_continue: n(
            "How many times Deskmate sends a failed delivery back by itself before telling you (0-2, default 0)",
          ),
        }),
        resources: o({
          pools: {
            type: "array",
            items: o({ pool: s(""), units: n("") }, ["pool"]),
          },
          locks: strs("Exclusive lock names, e.g. account:fg807"),
          numbered: strs("Numbered pools to draw one value from, e.g. testdb"),
          when: { type: "string", enum: ["turn", "job"] },
        }),
        rule_sets: strs("Rule template codes of this project"),
        cleanup: strs(
          "Shell commands Deskmate runs if a turn ends abnormally (close browser sessions, release outside locks)",
        ),
        priority: n("Higher starts first when queued"),
        trial: s(
          "Comparison id: jobs with the same id are the same task given to different models",
        ),
        handoff: b(
          "Default true: when its context is nearly full, continue in a fresh session with a handoff",
        ),
      },
      ["role"],
    ),
  ),
  tool(
    J.list,
    "List my jobs",
    "One line per job you dispatched: state, outcome, turn, time worked, time since last activity, pending questions. Use it to recover the full picture after your context was compacted.",
    o({ all: b("Include closed jobs") }),
    true,
  ),
  tool(
    J.status,
    "Look at one job",
    "Real clock and limits, last activity and what it is running right now, its plan, pending questions, context usage, commits and uncommitted files in its worktree. Looking does not disturb it.",
    o({ job }, ["job"]),
    true,
  ),
  tool(
    J.events,
    "Read events by cursor",
    "Events after a sequence number. Default kinds: what needs you (asks, reports, abnormal ends, quiet, violations, deadlines) plus carried status changes. kinds=['activity'] gives its tool-by-tool activity instead (for looking, not for routine use).",
    o({
      after: n("Sequence number already seen"),
      job: s("Only this job"),
      kinds: strs("Event kinds, or ['activity']"),
      limit: n(""),
    }),
    true,
  ),
  tool(
    J.wait,
    "Wait for the next event",
    "Block until any of your jobs produces an event that needs you, or the timeout. Prefer the `watch` monitor from jobs__health; use this when you have nothing else to do. Every return lists which jobs are still running.",
    o({
      after: n(
        "Sequence number already seen; default: the last one you were given",
      ),
      timeout_s: n("At most 240, default 60"),
    }),
    true,
  ),
  tool(
    J.send,
    "Instruct a job",
    "Tell a job something: a change of direction, a follow-up (starts a new turn when it is idle), or a review of its delivery. While it works, steer (default) injects into its current turn; queue waits for the turn to end; interrupt cancels the turn and continues with this message.",
    o(
      {
        job,
        message: s("What to tell it"),
        message_file: s("Or: path of a file"),
        kind: { type: "string", enum: ["directive", "rework"] },
        mode: { type: "string", enum: ["steer", "queue", "interrupt"] },
        limits: o({ soft_s: n(""), grace_s: n("") }),
      },
      ["job"],
    ),
  ),
  tool(
    J.answer,
    "Answer a job's question",
    "Answer one of its pending requests (request_id from the ask or permission event). For a question: the option number and/or words. For a permission: allow or deny. The answer is delivered both as the result of its waiting call and as a message from you.",
    o(
      {
        job,
        request_id: s(""),
        decision: s("Option number, words, allow or deny"),
        scope: {
          type: "string",
          enum: ["once", "turn"],
          description:
            "For a permission: turn = also allow the same kind of action (e.g. running commands) for the rest of its current turn",
        },
      },
      ["job", "request_id", "decision"],
    ),
  ),
  tool(
    J.cancel,
    "Stop a job",
    "Stop its current turn. graceful (default): it gets grace seconds to commit and report, then a hard stop. now: hard stop at once — cancel the turn, kill the processes it started in this turn, run its cleanup commands, release resources — and returns the scene (what is committed, uncommitted, what was running). Nothing is deleted; the job can be continued with jobs__send.",
    o({ job, mode: { type: "string", enum: ["graceful", "now"] } }, ["job"]),
  ),
  tool(
    J.result,
    "Get a job's result",
    "Three columns: reported (what it says, not vouched for), observed (what Deskmate saw: commits, files, real commands and exit codes, which cited paths exist), checks (acceptance commands Deskmate ran, with base-commit comparison). Plus the scene after an abnormal end.",
    o({ job, detail: { type: "string", enum: ["summary", "full"] } }, ["job"]),
    true,
  ),
  tool(
    J.rate,
    "Rate a job",
    "Rate the helper once you are done with the job; required before jobs__close. Score each dimension 0-100 against the brief, using the whole range (50 = usable after fixes, 90+ = used as delivered). The result shows the objective numbers beside your scores.",
    o(
      {
        job,
        dimensions: o({
          correct: n(""),
          complete: n(""),
          on_brief: n(""),
          efficient: n(""),
        }),
        task_type: s("Short label, e.g. bug fix"),
        reason: s("One sentence"),
      },
      ["job", "dimensions"],
    ),
  ),
  tool(
    J.trial,
    "Compare a trial",
    "Side-by-side table of the jobs you started with the same trial id (the same task given to different models): delivered or not, checks passed / failed / regressions, turns, questions, violations, time, context used, commits, files changed, your score. Rows stay blind (A, B, …) until every job in it is rated, so rate before you look at who did what. Without trial: list your trials.",
    o({
      trial: s("The trial id you passed to jobs__start"),
      reveal: b(
        "Show role, agent and model now even if not every row is rated (later scores are then not blind)",
      ),
    }),
    true,
  ),
  tool(
    J.close,
    "Close a job",
    "Close a job you no longer need: stops its process and its services, releases resources, unlocks its worktree and removes it only if nothing is uncommitted and its branch is merged. Refused while it runs, or if it is not rated yet.",
    o({ job, keep_workspace: b("Keep the worktree even if clean") }, ["job"]),
  ),
];

const TASK: KernelTool[] = [
  tool(
    K.brief,
    "Your brief",
    "Re-read who you are, who your lead is, your task and authority list, the real clock and time limits, and the state of every question you asked (pending or answered, with the answer). Read-only and cheap. Call it whenever you are unsure of your instructions.",
    o({}),
    true,
  ),
  tool(
    K.ask,
    "Ask your lead",
    "Ask your lead for a decision you are not authorized to make yourself (see your authority list). Your lead cannot see your normal replies — this tool is the only way a question reaches them. This call waits for the answer for a while; if the answer comes it is in the result. If it returns without an answer, do NOT wait or sleep: either take your default_action right away, or, if you set no_default, finish everything that does not depend on the decision and then hand in a report that says what is blocked. A late answer arrives as a message marked as coming from your lead. Keep it short: one-sentence question, one line per option.",
    o(
      {
        question: s("One sentence, at most 200 characters", 200),
        options: {
          type: "array",
          minItems: 2,
          maxItems: 4,
          items: { type: "string", maxLength: 140 },
          description:
            "Numbered options, one line each (at most 140 characters)",
        },
        recommend: s("Which option you recommend and why, one sentence", 200),
        default_action: s(
          "ONE concrete step you will take yourself if no answer comes — something that moves the work forward within your authority. Never 'wait', 'hold' or 'leave it pending': if no such step exists, omit this and set no_default.",
          200,
        ),
        no_default: b(
          "True when you truly cannot proceed on this point without the decision",
        ),
      },
      ["question", "options", "recommend"],
    ),
  ),
  tool(
    K.tell,
    "Tell your lead",
    "Tell your lead something they should know, without waiting for a reply. Use it rarely. attention: they would act differently if they knew this now (a risk, a wrong assumption in the brief, something that affects other work). fyi: a decision you made within your authority, or a finished major part. Do not report what you are reading, trying, or thinking — your lead can look at your progress whenever they want.",
    o(
      {
        text: s("Short and self-contained, at most 300 characters", 300),
        kind: {
          type: "string",
          enum: ["risk", "decision", "milestone", "finding"],
        },
        level: { type: "string", enum: ["attention", "fyi"] },
      },
      ["text", "kind", "level"],
    ),
  ),
  tool(
    K.report,
    "Hand in your work",
    "Hand in your work to your lead. This, not your last message, is your delivery. For each completion criterion give a status and the path of the evidence; say what is unfinished and why, the decisions you made yourself, and what you leave for your lead to decide. Call it before you end your turn; calling it again replaces the earlier report.",
    o(
      {
        summary: s("A few sentences", 600),
        items: {
          type: "array",
          items: o(
            {
              criterion: s(""),
              status: { type: "string", enum: ["done", "partial", "not_done"] },
              evidence: s("Path of the evidence (file, directory, commit)"),
            },
            ["criterion", "status"],
          ),
        },
        unfinished: strs("What is not done and why"),
        decisions: strs("Decisions you made yourself"),
        for_lead: strs("What you leave for your lead to decide"),
      },
      ["summary", "items"],
    ),
  ),
  tool(
    K.service,
    "Run a long-lived service",
    "Start a service that must keep running after your command ends (a dev server, a local stack). Deskmate runs it outside your process, keeps it until the job is closed, and lists it for your lead. Background processes you start yourself are cleaned up when your command ends.",
    o(
      {
        name: s("Short name"),
        command: s("Shell command"),
        cwd: s("Directory, default your workspace"),
        port: n(
          "TCP port it listens on; the call waits until it accepts connections",
        ),
      },
      ["name", "command"],
    ),
  ),
  tool(
    K.lease,
    "Take a lock or a pool unit",
    "Take an exclusive lock (e.g. account:fg807) or one unit of a pool that you did not get at dispatch. Returns at once: granted, or who holds it. Leases are released when the job's turn ends (or when the job closes).",
    o({ lock: s("Lock name"), pool: s("Pool name"), units: n("") }),
  ),
];

export const managerTools = (): KernelTool[] => MANAGER;
export const taskTools = (): KernelTool[] => TASK;

export const isManagerTool = (name: string) =>
  (Object.values(J) as string[]).includes(name);
export const isTaskTool = (name: string) =>
  (Object.values(K) as string[]).includes(name);
