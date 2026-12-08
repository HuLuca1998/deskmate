import { useEffect, useState } from "react";

/** 相对时间（5m、3h）共用的低频时钟，默认每 30 秒刷新一次 */
export function useMinuteClock(intervalMs = 30_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
