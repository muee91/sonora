"use client";
// Compact continuous studio slider (replaces chunky 40px 10-stop pill with BubbleSlider-style precision track)

import {
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  useVelocity,
} from "motion/react";
import { useEffect } from "react";

import { SlidingNumber } from "@/components/motion/sliding-number";
import { SPRING_GLIDE, SPRING_PANEL, SPRING_PRESS } from "@/lib/ease";
import { type SliderOptions, useSlider } from "@/lib/hooks/use-slider";
import { TOUCH_GESTURE_CLASS } from "@/lib/touch";
import { cn } from "@/lib/utils";

const SPRING_TILT = { stiffness: 300, damping: 26, mass: 0.35 } as const;
const FULL_TILT = 360;

export interface InlineSliderProps extends SliderOptions {
  /** Exact step size used for continuous snapping and keyboard increments. */
  step?: number;
  /** Compact label shown on the left above the track (or omitted if empty). */
  label: string;
  /** Formats the numeric readout without changing precision. */
  format?: (value: number) => string;
  /** Retained for API compatibility with previous pill ticks. */
  showTicks?: boolean;
  /** Classes merged onto the root element. */
  className?: string;
}

/**
 * Slim continuous slider with BubbleSlider-style spring feel and floating drag bubble.
 * Follows the exact `step` prop without coarse 10-stop quantization.
 */
export function InlineSlider({
  label,
  format = String,
  showTicks: _showTicks,
  className,
  ...options
}: InlineSliderProps) {
  const reduce = useReducedMotion();
  const step = options.step && options.step > 0 ? options.step : 1;
  const { percent, current, dragging, trackProps, sliderProps } = useSlider({
    ...options,
    step,
    "aria-label": options["aria-label"] ?? label,
    formatValueText: options.formatValueText ?? format,
  });

  const readout = format(current);
  const hasLabel = label.trim().length > 0;

  const target = useMotionValue(percent);
  useEffect(() => {
    target.set(percent);
  }, [percent, target]);

  const smooth = useSpring(target, SPRING_GLIDE);
  const pos = reduce || dragging ? target : smooth;
  const left = useMotionTemplate`${pos}%`;

  const velocity = useVelocity(pos);
  const lean = useSpring(
    useTransform(velocity, [-FULL_TILT, 0, FULL_TILT], [1, 0, -1], { clamp: true }),
    SPRING_TILT,
  );
  const tilt = useTransform(lean, (v) => v * 12);

  return (
    <div
      className={cn(
        "relative w-full select-none",
        hasLabel ? "space-y-1.5 py-0.5" : "flex items-center gap-3 py-1",
        options.disabled ? "pointer-events-none opacity-50" : undefined,
        className,
      )}
    >
      {hasLabel && (
        <div className="flex items-center justify-between gap-2 min-w-0">
          <span className="text-[12px] font-medium leading-4 text-ink-secondary truncate">
            {label}
          </span>
          <SlidingNumber
            value={readout}
            className="text-[12px] font-medium leading-4 text-ink-primary shrink-0"
          />
        </div>
      )}

      <div
        className={cn(
          "relative flex h-5 items-center",
          hasLabel ? "w-full px-2" : "min-w-0 flex-1 px-2",
        )}
      >
        <div
          {...trackProps}
          className={cn(
            "relative h-1.5 w-full touch-none rounded-full bg-[var(--surface-inner)] border border-[var(--border-subtle)]",
            TOUCH_GESTURE_CLASS,
            options.disabled ? undefined : "cursor-pointer active:cursor-grabbing",
          )}
        >
          {/* Active fill */}
          <motion.div
            aria-hidden="true"
            className="absolute inset-y-0 left-0 rounded-full bg-[var(--primary)]"
            style={{ width: left }}
          />

          {/* Crisp thumb */}
          <motion.div
            aria-hidden="true"
            className="absolute top-1/2 size-3.5 rounded-full border-2 border-[var(--primary)] bg-[var(--surface-card)] shadow-[0_1px_3px_rgba(0,0,0,0.35)]"
            style={{ left, x: "-50%", y: "-50%" }}
            animate={reduce ? undefined : { scale: dragging ? 1.2 : 1 }}
            transition={SPRING_PRESS}
          />

          {/* Floating drag bubble */}
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-4.5 z-20"
            style={{ left, x: "-50%" }}
          >
            <AnimatePresence>
              {dragging && (
                <motion.div
                  initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.65, y: 6 }}
                  animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
                  exit={
                    reduce
                      ? { opacity: 0, transition: { duration: 0.1 } }
                      : { opacity: 0, scale: 0.75, y: 4, transition: { duration: 0.1 } }
                  }
                  transition={reduce ? { duration: 0.1 } : SPRING_PANEL}
                  style={reduce ? undefined : { rotate: tilt, originY: 1 }}
                  className="rounded-md bg-[var(--ink-primary)] px-1.5 py-0.5 font-mono-tabular text-[11px] font-semibold leading-4 text-[var(--surface-canvas)] shadow-md whitespace-nowrap"
                >
                  <SlidingNumber value={readout} />
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>

          {/* Accessible interactive hit layer */}
          <button
            type="button"
            {...sliderProps}
            className="absolute -inset-x-2 -inset-y-2.5 touch-none rounded-full border-0 bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-0"
          />
        </div>
      </div>

      {!hasLabel && (
        <span className="w-12 text-right font-mono-tabular text-[12px] font-medium leading-4 text-ink-primary shrink-0">
          {readout}
        </span>
      )}
    </div>
  );
}
