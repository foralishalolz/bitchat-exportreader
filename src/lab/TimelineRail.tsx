import { useState, useRef, useEffect, type PointerEvent, type KeyboardEvent } from "react";
// Calendar adaptation of the archive reader's draggable timeline. The server only reads on release.
export const istDay = (ts: string) =>
  ts ? new Date(Date.parse(ts) + 19800000).toISOString().slice(0, 10) : "";
export function TimelineRail({
  start,
  end,
  now,
  seek,
}: {
  start: string;
  end: string;
  now: string;
  seek: (d: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, set] = useState<number>();
  const [height, resize] = useState(0);
  const grip = useRef(0);
  const first = Date.parse(start),
    span = (Date.parse(end) - first) / 86400000;
  const run = Math.max(1, height - 42);
  const offset = (n: number) => Math.min(span, Math.max(0, Math.round(n)));
  const index = drag ?? offset((Date.parse(now || end) - first) / 86400000);
  const at = (n: number) => new Date(first + n * 86400000).toISOString().slice(0, 10);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new ResizeObserver(() => resize(el.clientHeight));
    obs.observe(el);
    return () => obs.disconnect();
  }, [start, end]);
  if (!Number.isFinite(span) || span <= 0) return null;
  const px = (run * index) / span;
  const locate = (e: PointerEvent<HTMLDivElement>) =>
    offset(((e.clientY - e.currentTarget.getBoundingClientRect().top - grip.current) * span) / run);
  function down(e: PointerEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    if (e.button !== 0 || (e.pointerType === "touch" && e.target === el)) return;
    el.setPointerCapture(e.pointerId);
    const pos = e.clientY - el.getBoundingClientRect().top - px;
    grip.current = pos >= 0 && pos <= 42 ? pos : 21;
    set(locate(e));
  }
  function keys(e: KeyboardEvent) {
    const value: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      PageUp: index - 30,
      PageDown: index + 30,
      Home: 0,
      End: span,
    };
    if (!Object.prototype.hasOwnProperty.call(value, e.key)) return;
    e.preventDefault();
    seek(at(offset(value[e.key])));
  }
  return (
    <div
      ref={ref}
      role="slider"
      className="date-rail"
      tabIndex={0}
      aria-label="Timeline"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={span}
      aria-valuenow={index}
      aria-valuetext={at(index)}
      onKeyDown={keys}
      onPointerDown={down}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) set(locate(e));
      }}
      onPointerCancel={() => set(undefined)}
      onLostPointerCapture={() => set(undefined)}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          const next = locate(e);
          set(undefined);
          if (next !== index || drag !== undefined) seek(at(next));
        }
      }}
    >
      <span style={{ top: px }} title={"Jump by date · " + at(index)}>
        {drag !== undefined && <b>{at(index)} IST</b>}
      </span>
    </div>
  );
}
