import { readEnvelope } from "../contract/api/envelope.ts";
import { parseSse } from "../contract/api/events.ts";
import { ROUTES } from "../contract/api/routes.ts";
import { type JobEvent, readJobEvent } from "../contract/jobs.ts";

/**
 * deskmate jobs tail / wait（adr-036 §7.3）：外部管理者挂在监视里的那条流。
 * 一行一条要它管的事件，行首是序号；先补发游标之后的，再跟着推送走。断了自己重连，连不上时打一行再退出，
 * 不安静地挂着（监视只看得到输出，进程死了它只知道「结束了」）。
 */

interface Runtime {
  port: number;
  token: string;
}

const RECONNECT_MS = 60_000;

export async function watchJobs(
  runtime: () => Runtime | undefined,
  o: { manager: string; after?: number; once: boolean; timeoutS?: number },
  json: boolean,
): Promise<void> {
  let cursor = o.after;
  let printed = 0;
  const print = (e: JobEvent) => {
    if (cursor !== undefined && e.seq <= cursor) return;
    cursor = e.seq;
    if (e.level !== "wake") return;
    printed++;
    console.log(json ? JSON.stringify(e) : `${e.seq} ${e.line}`);
    if (o.once) process.exit(0);
  };
  const get = async (rt: Runtime, path: string) => {
    const res = await fetch(`http://127.0.0.1:${rt.port}${path}`, {
      headers: { Authorization: `Bearer ${rt.token}` },
      signal: AbortSignal.timeout(15_000),
    });
    return readEnvelope(await res.json().catch(() => null));
  };
  const catchUp = async (rt: Runtime) => {
    if (cursor === undefined) {
      const st = await get(rt, ROUTES.jobsGetState.path);
      const d = st?.data as
        | { lastSeq?: unknown; managers?: { id: string }[] }
        | undefined;
      if (!d?.managers?.some((m) => m.id === o.manager)) {
        console.log(
          `0 [deskmate] UNKNOWN MANAGER ${o.manager}: this connection was revoked or never existed`,
        );
        process.exit(1);
      }
      cursor = typeof d.lastSeq === "number" ? d.lastSeq : 0;
      return;
    }
    for (;;) {
      const env = await get(
        rt,
        `${ROUTES.jobsListEvents.path}?manager=${encodeURIComponent(o.manager)}&after=${cursor}&limit=500`,
      );
      const d = env?.data as
        | { events?: unknown[]; missed?: number }
        | undefined;
      const list = (d?.events ?? [])
        .map(readJobEvent)
        .filter((e): e is JobEvent => e !== undefined);
      if (d?.missed)
        console.log(
          `${cursor} [deskmate] MISSED ${d.missed} older event(s) that are no longer kept`,
        );
      for (const e of list) print(e);
      if (list.length < 500) return;
    }
  };
  if (o.timeoutS)
    setTimeout(() => {
      if (printed === 0)
        console.log(`${cursor ?? 0} [deskmate] NO EVENTS in ${o.timeoutS}s`);
      process.exit(0);
    }, o.timeoutS * 1000).unref();
  let lost = 0;
  for (;;) {
    const rt = runtime();
    try {
      if (!rt) throw new Error("not running");
      await catchUp(rt);
      const res = await fetch(
        `http://127.0.0.1:${rt.port}${ROUTES.eventsStream.path}`,
        {
          headers: { Authorization: `Bearer ${rt.token}` },
        },
      );
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      lost = 0;
      let buffer = "";
      for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
        const parsed = parseSse(buffer + Buffer.from(chunk).toString("utf8"));
        buffer = parsed.rest;
        for (const ev of parsed.events) {
          if (ev.type !== "jobs.event") continue;
          const e = readJobEvent(ev.payload);
          if (e && e.manager === o.manager) print(e);
        }
      }
    } catch {
      // 连不上或断了：一会儿再连
    }
    lost ||= Date.now();
    if (Date.now() - lost > RECONNECT_MS) {
      console.log(
        `${cursor ?? 0} [deskmate] UNREACHABLE Deskmate stopped answering; re-run with --after ${cursor ?? 0}`,
      );
      process.exit(2);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}
