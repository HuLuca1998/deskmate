type HeadersInit = ConstructorParameters<typeof Headers>[0];

/** 按字节限制慢消费者的推送积压；溢出后只保留一次整份重取通知。 */
export function sseStream(o: { maxBytes?: number; onCancel: () => void }): {
  response(headers?: HeadersInit): Response;
  send(type: string, data: unknown): void;
  ping(): void;
  close(): void;
} {
  const enc = new TextEncoder();
  const max = o.maxBytes ?? 256 * 1024;
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let queue: Uint8Array[] = [];
  let bytes = 0;
  let resync = false;
  let closed = false;
  const reset = () => {
    queue = [];
    bytes = 0;
    resync = false;
  };
  const body = new ReadableStream<Uint8Array>(
    {
      start(c) {
        controller = c;
      },
      pull(c) {
        while (queue.length && (c.desiredSize ?? 0) > 0) {
          const chunk = queue.shift();
          if (chunk) {
            bytes -= chunk.byteLength;
            c.enqueue(chunk);
          }
        }
        if (!queue.length) resync = false;
      },
      cancel() {
        closed = true;
        reset();
        o.onCancel();
      },
    },
    { highWaterMark: 64 * 1024, size: (chunk) => chunk.byteLength },
  );
  return {
    response(headers) {
      const h = new Headers(headers);
      h.set("content-type", "text/event-stream");
      h.set("cache-control", "no-cache");
      return new Response(body, { headers: h });
    },
    send(type, data) {
      if (closed || resync) return;
      const chunk = enc.encode(
        `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`,
      );
      if (!queue.length && (controller.desiredSize ?? 0) > 0)
        controller.enqueue(chunk);
      else {
        queue.push(chunk);
        bytes += chunk.byteLength;
        if (bytes > max) {
          queue = [enc.encode("event: resync\ndata: {}\n\n")];
          bytes = queue[0]?.byteLength ?? 0;
          resync = true;
        }
      }
    },
    ping() {
      if (!closed) controller.enqueue(enc.encode(": ping\n\n"));
    },
    close() {
      if (!closed) {
        closed = true;
        reset();
        controller.close();
      }
    },
  };
}
