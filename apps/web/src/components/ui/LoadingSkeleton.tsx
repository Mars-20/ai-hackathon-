// ─────────────────────────────────────────────────────────────────────────────
// LoadingSkeleton — animated shimmer skeletons for every content shape used
// across the AI-OS Validation Copilot UI.
//
// Design decisions:
// - Pure Tailwind CSS animation via `animate-pulse` (built-in) so no extra deps
//   are needed. The `.shimmer` class from globals.css is an alternative for a
//   directional sweep; both are RTL-safe (percentage-based, no fixed offsets).
// - `dir` is forwarded to the wrapper so flex/grid layouts mirror correctly
//   in RTL contexts without any extra CSS work.
// - Each skeleton type is a self-contained sub-component exposed only via the
//   single `<LoadingSkeleton type="..." />` API to keep the import surface tiny.
// ─────────────────────────────────────────────────────────────────────────────

import { clsx } from "clsx";

// ── Types ────────────────────────────────────────────────────────────────────

export type SkeletonType = "card" | "text" | "table" | "chart" | "avatar";

export interface LoadingSkeletonProps {
  /**
   * Shape variant to render.
   * @default "card"
   */
  type?: SkeletonType;
  /**
   * Number of text lines (only used when `type="text"` or `type="table"`).
   * @default 3
   */
  lines?: number;
  /**
   * Additional CSS classes forwarded to the outermost wrapper.
   */
  className?: string;
  /**
   * Pass "rtl" to mirror layout for Arabic. Inherited from parent in practice.
   * @default "ltr"
   */
  dir?: "ltr" | "rtl";
}

// ── Shared primitive ─────────────────────────────────────────────────────────

/** Single shimmer bar. Width and height are controlled via className or style. */
function Bar({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <div
      style={style}
      className={clsx(
        "rounded-md bg-white/5 animate-pulse",
        className,
      )}
    />
  );
}

// ── Card skeleton ─────────────────────────────────────────────────────────────

function CardSkeleton({ dir }: { dir?: "ltr" | "rtl" }) {
  return (
    <div
      dir={dir}
      className="rounded-2xl border border-white/5 bg-[#111827] p-5 flex flex-col gap-4"
    >
      {/* Header row */}
      <div className="flex items-center gap-3">
        <Bar className="h-10 w-10 rounded-full shrink-0" />
        <div className="flex-1 flex flex-col gap-2">
          <Bar className="h-3 w-2/5" />
          <Bar className="h-2.5 w-1/3" />
        </div>
      </div>
      {/* Body */}
      <Bar className="h-2.5 w-full" />
      <Bar className="h-2.5 w-5/6" />
      <Bar className="h-2.5 w-4/6" />
      {/* Footer */}
      <div className="flex gap-2 pt-1">
        <Bar className="h-7 w-20 rounded-full" />
        <Bar className="h-7 w-16 rounded-full" />
      </div>
    </div>
  );
}

// ── Text skeleton ─────────────────────────────────────────────────────────────

/** Renders `lines` shimmer lines mimicking a paragraph of text. */
function TextSkeleton({ lines = 3, dir }: { lines?: number; dir?: "ltr" | "rtl" }) {
  // Vary last line width to look natural.
  const widths = ["w-full", "w-11/12", "w-10/12", "w-9/12", "w-8/12", "w-7/12", "w-6/12"];
  return (
    <div dir={dir} className="flex flex-col gap-2.5">
      {Array.from({ length: lines }).map((_, i) => (
        <Bar
          key={i}
          className={clsx(
            "h-3",
            i === lines - 1
              ? widths[Math.min(i, widths.length - 1)]
              : "w-full",
          )}
        />
      ))}
    </div>
  );
}

// ── Table skeleton ────────────────────────────────────────────────────────────

function TableSkeleton({ lines = 5, dir }: { lines?: number; dir?: "ltr" | "rtl" }) {
  return (
    <div dir={dir} className="flex flex-col gap-0 overflow-hidden rounded-2xl border border-white/5">
      {/* Header */}
      <div className="flex gap-4 border-b border-white/5 bg-white/[0.02] px-4 py-3">
        {[40, 100, 60, 80].map((w, i) => (
          <Bar key={i} className={`h-3 w-${w === 40 ? "10" : w === 100 ? "24" : w === 60 ? "16" : "20"}`} />
        ))}
      </div>
      {/* Rows */}
      {Array.from({ length: lines }).map((_, i) => (
        <div
          key={i}
          className="flex items-center gap-4 border-b border-white/5 px-4 py-3 last:border-0"
        >
          <Bar className="h-7 w-7 rounded-full shrink-0" />
          <Bar className="h-3 flex-1" />
          <Bar className="h-3 w-16 shrink-0" />
          <Bar className="h-5 w-14 rounded-full shrink-0" />
        </div>
      ))}
    </div>
  );
}

// ── Chart skeleton ────────────────────────────────────────────────────────────

function ChartSkeleton({ dir }: { dir?: "ltr" | "rtl" }) {
  // Fake bar-chart columns with varied heights.
  const heights = [60, 80, 45, 95, 70, 55, 85, 65, 75, 50];
  return (
    <div
      dir={dir}
      className="rounded-2xl border border-white/5 bg-[#111827] p-5 flex flex-col gap-4"
    >
      {/* Legend */}
      <div className="flex items-center gap-3">
        <Bar className="h-3 w-24" />
        <div className="flex-1" />
        <Bar className="h-6 w-20 rounded-full" />
      </div>
      {/* Chart area */}
      <div className="flex items-end gap-2 h-32 pt-2">
        {heights.map((h, i) => (
          <Bar
            key={i}
            className="flex-1 rounded-t-md"
            style={{ height: `${h}%` } as React.CSSProperties}
          />
        ))}
      </div>
      {/* X-axis labels */}
      <div className="flex gap-2">
        {Array.from({ length: 10 }).map((_, i) => (
          <Bar key={i} className="h-2 flex-1" />
        ))}
      </div>
    </div>
  );
}

// ── Avatar skeleton ───────────────────────────────────────────────────────────

function AvatarSkeleton({ dir }: { dir?: "ltr" | "rtl" }) {
  return (
    <div dir={dir} className="flex items-center gap-3">
      <Bar className="h-12 w-12 rounded-full shrink-0" />
      <div className="flex flex-col gap-2">
        <Bar className="h-3 w-28" />
        <Bar className="h-2.5 w-20" />
      </div>
    </div>
  );
}

// ── Main export ───────────────────────────────────────────────────────────────

/**
 * LoadingSkeleton renders an animated shimmer placeholder for content that is
 * still loading. Choose the `type` that best matches the shape of your data.
 *
 * @example
 * // Show a card skeleton while fetching
 * <LoadingSkeleton type="card" />
 *
 * @example
 * // Show 5 table rows in RTL layout
 * <LoadingSkeleton type="table" lines={5} dir="rtl" />
 */
export default function LoadingSkeleton({
  type = "card",
  lines = 3,
  className,
  dir = "ltr",
}: LoadingSkeletonProps) {
  return (
    <div className={clsx("w-full", className)} dir={dir}>
      {type === "card" && <CardSkeleton dir={dir} />}
      {type === "text" && <TextSkeleton lines={lines} dir={dir} />}
      {type === "table" && <TableSkeleton lines={lines} dir={dir} />}
      {type === "chart" && <ChartSkeleton dir={dir} />}
      {type === "avatar" && <AvatarSkeleton dir={dir} />}
    </div>
  );
}
