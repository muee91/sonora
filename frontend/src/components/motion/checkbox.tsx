"use client";
// beui.dev/components/motion/checkbox

import { motion, useReducedMotion } from "motion/react";
import { useId } from "react";
import { EASE_OUT, SPRING_PRESS } from "@/lib/ease";
import { cn } from "@/lib/utils";

export interface CheckboxProps {
  /** Controlled checked state. */
  checked: boolean;
  /** Called with the next checked state on toggle. */
  onCheckedChange: (checked: boolean) => void;
  /** Disables interaction and dims the control. */
  disabled?: boolean;
  /** Renders the mixed/indeterminate dash state instead of a check. */
  indeterminate?: boolean;
  /** Optional visible label beside the checkbox. */
  label?: string;
  /** Optional helper description rendered beneath the label. */
  description?: string;
  /** Classes merged onto the root wrapper. */
  className?: string;
  /** Optional explicit id for label association. */
  id?: string;
  /** Accessible name when no visible `label` is provided. */
  "aria-label"?: string;
  /** Optional id of describing element. */
  "aria-describedby"?: string;
}

const CHECK_PATH = "M5 12.5l4.2 4.2L19 7";
const DASH_PATH = "M6 12h12";

export function Checkbox({
  checked,
  onCheckedChange,
  disabled = false,
  indeterminate = false,
  label,
  description,
  className,
  id: explicitId,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
}: CheckboxProps) {
  const autoId = useId();
  const id = explicitId ?? autoId;
  const descId = description ? `${id}-desc` : undefined;
  const describedBy = [ariaDescribedBy, descId].filter(Boolean).join(" ") || undefined;
  const reduce = Boolean(useReducedMotion());
  const isActive = checked || indeterminate;

  const box = (
    <motion.button
      id={id}
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      disabled={disabled}
      whileTap={reduce || disabled ? undefined : { scale: 0.9 }}
      transition={reduce ? { duration: 0 } : SPRING_PRESS}
      onClick={() => {
        if (disabled) return;
        onCheckedChange(indeterminate ? true : !checked);
      }}
      data-state={indeterminate ? "indeterminate" : checked ? "checked" : "unchecked"}
      className={cn(
        "relative mt-0.5 inline-flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-[5px] border outline-none transition-colors duration-150",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        "disabled:cursor-not-allowed disabled:opacity-50",
        isActive
          ? "border-primary bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
          : "border-(--color-border-strong) bg-surface-recessed text-transparent hover:border-primary/60",
      )}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="size-3"
      >
        {indeterminate ? (
          <motion.path
            key="dash"
            d={DASH_PATH}
            initial={{ pathLength: reduce ? 1 : 0, opacity: reduce ? 1 : 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={reduce ? { duration: 0 } : { duration: 0.16, ease: EASE_OUT }}
          />
        ) : checked ? (
          <motion.path
            key="check"
            d={CHECK_PATH}
            initial={{ pathLength: reduce ? 1 : 0, opacity: reduce ? 1 : 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={reduce ? { duration: 0 } : { duration: 0.2, ease: EASE_OUT }}
          />
        ) : null}
      </svg>
    </motion.button>
  );

  if (!label && !description) {
    return <span className={cn("inline-flex items-center", className)}>{box}</span>;
  }

  return (
    <div className={cn("inline-flex items-start gap-2.5", className)}>
      {box}
      <div className="min-w-0 leading-snug">
        {label ? (
          <label
            htmlFor={id}
            className={cn(
              "block text-[12px] font-medium text-ink-primary select-none",
              disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
            )}
          >
            {label}
          </label>
        ) : null}
        {description ? (
          <p id={descId} className="mt-0.5 text-[11px] text-ink-muted">
            {description}
          </p>
        ) : null}
      </div>
    </div>
  );
}
