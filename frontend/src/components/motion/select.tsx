"use client";
// beui.dev/components/motion/select/default

import { Check, ChevronDown } from "lucide-react";
import {
  AnimatePresence,
  animate,
  type MotionValue,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useTransform,
  type Variants,
} from "motion/react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { MENU_ITEM_CLASS, MenuItemHighlight } from "@/components/motion/menu/menu-item-highlight";
import { EASE_OUT } from "@/lib/ease";
import { type DismissReason, useDismiss } from "@/lib/hooks/use-dismiss";
import { type ListboxRow, useListbox } from "@/lib/hooks/use-listbox";
import { useSound } from "@/lib/sound";
import { closeSound } from "@/lib/sounds/close";
import { openSound } from "@/lib/sounds/open";
import { selectSound } from "@/lib/sounds/select";
import { cn } from "@/lib/utils";

// One progress value drives the surface, gap, corners and chevron. This short
// spring suits the full reveal distance; each reader clamps its small internal
// overshoot, so all visible endpoints settle together. Rows share a short
// reveal so long lists have no late entries.
const UNFOLD_SPRING = {
  type: "spring",
  visualDuration: 0.2,
  bounce: 0.12,
} as const;
// Exits are faster than entrances: the panel folds back on a short ease.
const UNFOLD_EXIT = { duration: 0.15, ease: EASE_OUT } as const;
// Opened or closed from the keyboard: no motion at all.
const INSTANT = { duration: 0 } as const;
// The trigger's label rolls when the value changes: the old one rises out,
// faster than the new one rises in, with a 2px blur that hides the overlap.
const LABEL_IN = { duration: 0.18, ease: EASE_OUT } as const;
const LABEL_OUT = { duration: 0.12, ease: EASE_OUT } as const;
// The trigger is a pill (half its h-10 height). The panel is rounded-2xl, the
// radius every floating list in the library uses.
const TRIGGER_RADIUS = 20;
const PANEL_RADIUS = 16;
// How far the open panel sits from the trigger once it has pulled away.
const GAP = 8;
// The surface starts as a thin lip flush against the trigger's edge.
const LIP = 8;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// `custom` is the instant flag: rows of a list opened from the keyboard are
// simply there, like the panel around them.
const ITEM_VARIANTS: Variants = {
  // A shared short reveal keeps late rows in long, scrolled lists ready with
  // the surface. Per-index staggering can delay visible rows by over a second.
  hidden: (instant = false) => ({
    opacity: 0,
    y: -4,
    transition: instant ? INSTANT : { duration: 0.08, ease: EASE_OUT },
  }),
  show: (instant = false) => ({
    opacity: 1,
    y: 0,
    transition: instant ? INSTANT : { duration: 0.12, ease: EASE_OUT },
  }),
};

type Placement = "bottom" | "top";

interface SelectContextValue {
  value: string | undefined;
  open: boolean;
  /** `instant` skips the unfold: the keyboard asked for it. */
  setOpen: (open: boolean, quiet?: boolean, instant?: boolean) => void;
  select: (value: string, instant?: boolean) => void;
  register: (value: string, label: string, disabled: boolean) => void;
  unregister: (value: string) => void;
  labelFor: (value: string | undefined) => string | undefined;
  rows: ListboxRow[];
  /** Closes the panel; focus inside it returns to the trigger. */
  close: (quiet?: boolean, instant?: boolean) => void;
  /** Whether the latest open or close skips its animation. */
  instant: boolean;
  reduce: boolean;
  progress: MotionValue<number>;
  triggerId: string;
  listId: string;
  triggerRef: RefObject<HTMLButtonElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
  disabled: boolean;
  rounded: "sm" | "md" | "lg" | "pill";
  placement: Placement;
  setPlacement: (p: Placement) => void;
}

const SelectContext = createContext<SelectContextValue | null>(null);
// The active option (resolved during render by the content), whether its
// highlight glides (after the pointer) or jumps (after a key), and how a
// pointer resting on an option makes it the active one.
interface ActiveOption {
  activeId: string | undefined;
  glide: boolean;
  setActive: (id: string) => void;
}
const ActiveOptionContext = createContext<ActiveOption>({
  activeId: undefined,
  glide: true,
  setActive: () => {},
});

function useSelectContext(component: string) {
  const ctx = useContext(SelectContext);
  if (!ctx) throw new Error(`${component} must be used within <Select>`);
  return ctx;
}

export interface SelectProps {
  /** The selected value, for controlled use. */
  value?: string;
  /** The initial value when uncontrolled. */
  defaultValue?: string;
  /** Called with the new value when an option is picked. */
  onValueChange?: (value: string) => void;
  /**
   * Controlled open state of the panel. A layout that stacks selects can hold
   * this to keep exactly one panel open - the panel is absolutely positioned
   * inside its field, so two open at once paint over each other's options.
   */
  open?: boolean;
  /** Uncontrolled initial open state. Default false. */
  defaultOpen?: boolean;
  /**
   * Fires whenever the panel opens or closes. The panel is absolutely
   * positioned inside the field, so a layout that stacks selects has to know
   * which one is open to paint it above its neighbours.
   */
  onOpenChange?: (open: boolean) => void;
  /** Disables the trigger so the panel cannot open. Default: false */
  disabled?: boolean;
  /** Play open and close swishes and a select on a pick. Off by default; a `SoundProvider` can mute it app-wide. */
  sound?: boolean;
  /** Corner geometry for trigger and panel. Default: "md" */
  rounded?: "sm" | "md" | "lg" | "pill";
  /** Classes merged onto the root element. */
  className?: string;
  children: ReactNode;
}

export function Select({
  value,
  defaultValue,
  onValueChange,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  disabled = false,
  sound = false,
  rounded = "md",
  className,
  children,
}: SelectProps) {
  const reduce = useReducedMotion() ?? false;
  const baseId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const [internal, setInternal] = useState(defaultValue);
  const [labels, setLabels] = useState<
    Map<string, { label: string; disabled: boolean }>
  >(new Map());
  const [placement, setPlacement] = useState<Placement>("bottom");
  const [instant, setInstant] = useState(false);

  const controlled = value !== undefined;
  const current = controlled ? value : internal;
  const openControlled = openProp !== undefined;
  const open = openControlled ? openProp : internalOpen;
  const progress = useMotionValue(open ? 1 : 0);

  const playOpen = useSound(openSound, { enabled: sound });
  const playClose = useSound(closeSound, { enabled: sound });
  const playSelect = useSound(selectSound, { enabled: sound });

  // `quiet` skips the close sweep when a pick already made its own sound.
  const setOpen = useCallback(
    (next: boolean, quiet = false, now = false) => {
      if (next !== open) {
        if (!quiet) {
          if (next) playOpen();
          else playClose();
        }
        setInstant(now);
      }
      if (!openControlled) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange, openControlled, open, playOpen, playClose],
  );

  // The panel turns inert as it closes, which would drop focus held inside it
  // on the page body. Hand it back to the trigger before that happens.
  const close = useCallback(
    (quiet = false, now = false) => {
      const trigger = triggerRef.current ?? document.getElementById(`${baseId}-trigger`);
      const active = document.activeElement;
      if (
        active &&
        (rootRef.current?.contains(active) || panelRef.current?.contains(active)) &&
        active !== trigger
      )
        trigger?.focus();
      setOpen(false, quiet, now);
    },
    [baseId, setOpen],
  );

  const select = useCallback(
    (next: string, now = false) => {
      playSelect();
      if (!controlled) setInternal(next);
      onValueChange?.(next);
      close(true, now);
    },
    [controlled, onValueChange, close, playSelect],
  );

  const register = useCallback((v: string, label: string, disabled: boolean) => {
    setLabels((m) => {
      const entry = m.get(v);
      if (entry?.label === label && entry.disabled === disabled) return m;
      return new Map(m).set(v, { label, disabled });
    });
  }, []);
  const unregister = useCallback((v: string) => {
    setLabels((m) => {
      if (!m.has(v)) return m;
      const next = new Map(m);
      next.delete(v);
      return next;
    });
  }, []);

  // Reduced motion has no travel, so the progress only carries a short fade.
  useEffect(() => {
    const animation = animate(
      progress,
      open ? 1 : 0,
      instant ? INSTANT : reduce ? { duration: 0.12 } : open ? UNFOLD_SPRING : UNFOLD_EXIT,
    );
    return () => animation.stop();
  }, [open, progress, reduce, instant]);

  // Escape hands focus back to the trigger and closes at once; an outside
  // press leaves focus where the press put it and folds the panel away.
  const dismiss = useCallback(
    (reason: DismissReason) => (reason === "escape" ? close(false, true) : setOpen(false)),
    [close, setOpen],
  );
  const insidePanel = useCallback(
    (target: Element) => Boolean(panelRef.current?.contains(target)),
    [],
  );
  useDismiss(open, dismiss, rootRef, { ignore: insidePanel });

  const rows = useMemo(
    () =>
      Array.from(labels, ([id, entry]) => ({
        id,
        label: entry.label,
        disabled: entry.disabled,
      })),
    [labels],
  );

  const ctx = useMemo<SelectContextValue>(
    () => ({
      value: current,
      open,
      setOpen,
      select,
      register,
      unregister,
      labelFor: (v) => (v === undefined ? undefined : labels.get(v)?.label),
      rows,
      close,
      instant,
      reduce,
      progress,
      triggerId: `${baseId}-trigger`,
      listId: `${baseId}-list`,
      triggerRef,
      panelRef,
      disabled,
      rounded,
      placement,
      setPlacement,
    }),
    [
      current,
      open,
      setOpen,
      select,
      register,
      unregister,
      labels,
      rows,
      close,
      instant,
      reduce,
      progress,
      baseId,
      disabled,
      rounded,
      placement,
    ],
  );

  return (
    <SelectContext.Provider value={ctx}>
      <div ref={rootRef} className={cn("relative", className)}>
        {children}
      </div>
    </SelectContext.Provider>
  );
}

export interface SelectTriggerProps {
  /** Classes merged onto the trigger button. */
  className?: string;
  /** Optional accessible label for the trigger button. */
  "aria-label"?: string;
  /** Optional accessible description ID(s) for the trigger button. */
  "aria-describedby"?: string;
  /** Optional accessible labelling ID(s) for the trigger button. */
  "aria-labelledby"?: string;
  /** Optional tooltip title for the trigger button. */
  title?: string;
  /** Optional test identifier. */
  "data-testid"?: string;
  children: ReactNode;
}

export function SelectTrigger({
  className,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  "aria-labelledby": ariaLabelledBy,
  title,
  "data-testid": dataTestId,
  children,
}: SelectTriggerProps) {
  const ctx = useSelectContext("SelectTrigger");
  const isTop = ctx.placement === "top";
  const triggerRadius =
    ctx.rounded === "sm"
      ? 6
      : ctx.rounded === "md"
        ? 8
        : ctx.rounded === "lg"
          ? 10
          : TRIGGER_RADIUS;
  // The edge facing the panel flattens while the panel is attached to it and
  // rounds back as the panel pulls away - the two pinch apart - on the same
  // curve the panel moves on. The far edge stays rounded.
  const nearRadius = useTransform(
    ctx.progress,
    [0, 0.2, 0.4, 1],
    [triggerRadius, 0, 0, triggerRadius],
  );
  const rotate = useTransform(ctx.progress, (p) =>
    ctx.reduce ? (ctx.open ? 180 : 0) : Math.min(1, Math.max(0, p)) * 180,
  );
  return (
    <motion.button
      ref={ctx.triggerRef}
      type="button"
      id={ctx.triggerId}
      disabled={ctx.disabled}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      title={title}
      data-testid={dataTestId}
      aria-haspopup="listbox"
      aria-expanded={ctx.open}
      aria-controls={ctx.listId}
      // `detail` is 0 for a click the keyboard made (Enter, Space): no unfold.
      onClick={(event) => ctx.setOpen(!ctx.open, false, event.detail === 0)}
      onKeyDown={(event) => {
        if (
          !ctx.open &&
          (event.key === "ArrowDown" || event.key === "ArrowUp")
        ) {
          event.preventDefault();
          ctx.setOpen(true, false, true);
        }
      }}
      style={{
        borderTopLeftRadius: ctx.reduce || !isTop ? triggerRadius : nearRadius,
        borderTopRightRadius: ctx.reduce || !isTop ? triggerRadius : nearRadius,
        borderBottomLeftRadius: ctx.reduce || isTop ? triggerRadius : nearRadius,
        borderBottomRightRadius: ctx.reduce || isTop ? triggerRadius : nearRadius,
      }}
      className={cn(
        "relative z-10 flex h-10 w-full items-center justify-between gap-2 border border-border bg-background px-4 text-sm text-foreground outline-none transition-colors",
        "hover:border-(--color-border-strong) focus-visible:ring-2 focus-visible:ring-foreground/20",
        "disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
    >
      {children}
      <motion.span
        aria-hidden
        style={{ rotate }}
        className="shrink-0 text-muted-foreground"
      >
        <ChevronDown className={ctx.rounded === "pill" ? "h-4 w-4" : "h-3.5 w-3.5"} />
      </motion.span>
    </motion.button>
  );
}

export interface SelectValueProps {
  /** Text shown while nothing is selected. Default: "Select" */
  placeholder?: string;
  /** Classes merged onto the label wrapper. */
  className?: string;
}

export function SelectValue({ placeholder, className }: SelectValueProps) {
  const ctx = useSelectContext("SelectValue");
  const label = ctx.labelFor(ctx.value);
  const text = label ?? placeholder ?? "Select";
  // A pick from the keyboard swaps the label at once; reduced motion keeps a
  // short crossfade without the travel.
  const still = ctx.instant || ctx.reduce;
  const swap = ctx.instant ? INSTANT : ctx.reduce ? { duration: 0.12 } : LABEL_IN;
  return (
    // Both labels share one grid cell, so the outgoing one never takes space
    // or moves the chevron, and both truncate the same way.
    <span className={cn("grid min-w-0 flex-1 overflow-hidden text-left", className)}>
      <AnimatePresence initial={false}>
        <motion.span
          key={text}
          initial={still ? { opacity: 0 } : { opacity: 0, y: "70%", filter: "blur(2px)" }}
          animate={{ opacity: 1, y: "0%", filter: "blur(0px)" }}
          exit={
            still
              ? { opacity: 0, transition: swap }
              : { opacity: 0, y: "-70%", filter: "blur(2px)", transition: LABEL_OUT }
          }
          transition={swap}
          className={cn(
            "col-start-1 row-start-1 block truncate",
            label ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export interface SelectContentProps {
  /** Horizontal alignment relative to the trigger. Default: "auto" */
  align?: "auto" | "start" | "end";
  /** Classes merged onto the options panel. */
  className?: string;
  children: ReactNode;
}

interface PortalCoords {
  left: number;
  top: number;
  bottom: number;
  minWidth: number;
  maxWidth: number;
  maxListHeight: number;
}

export function SelectContent({ align = "auto", className, children }: SelectContentProps) {
  const ctx = useSelectContext("SelectContent");
  const { panelRef, triggerRef } = ctx;
  const [height, setHeight] = useState(0);
  const [coords, setCoords] = useState<PortalCoords>({
    left: 0,
    top: 0,
    bottom: 0,
    minWidth: 0,
    maxWidth: 420,
    maxListHeight: 240,
  });
  const { open, progress, reduce, setPlacement } = ctx;
  const { activeId, onKeyDown, moveTo } = useListbox({
    open,
    rows: ctx.rows,
    selected: ctx.value,
    list: panelRef,
  });
  const [glide, setGlide] = useState(true);
  const active = useMemo<ActiveOption>(
    () => ({ activeId, glide, setActive: moveTo }),
    [activeId, glide, moveTo],
  );

  // Keep descendants laid out while hidden: display:none resets nested
  // scrollers in Chromium. Collapse only the hidden outer footprint after
  // exit so it cannot extend page scrolling. Opening restores the full box
  // before measurement or focus; neither layout change is animated.
  const [exiting, setExiting] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) setExiting(true);
  }
  const present = open || exiting;
  useMotionValueEvent(progress, "animationComplete", () => {
    if (progress.get() === 0) setExiting(false);
  });

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current ?? document.getElementById(ctx.triggerId);
    const node = panelRef.current;
    if (!trigger || !node) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const PAD = 8;
    const panelHeight = node.offsetHeight;
    setHeight((prev) => (prev === panelHeight ? prev : panelHeight));

    const below = vh - rect.bottom - GAP - PAD;
    const above = rect.top - GAP - PAD;
    let effectivePlacement: Placement = ctx.placement;
    if (open) {
      effectivePlacement =
        below < Math.min(panelHeight || 240, 240) + 8 && above > below ? "top" : "bottom";
      setPlacement(effectivePlacement);
    }
    const availY = effectivePlacement === "top" ? above : below;
    const maxListHeight = Math.max(120, Math.min(240, availY - 12));

    const maxWidth = Math.max(rect.width, Math.min(420, vw - PAD * 2));
    const panelWidth = Math.max(rect.width, node.offsetWidth);
    const effectiveW = Math.min(panelWidth, maxWidth);
    let desiredLeft: number;
    if (align === "end") {
      desiredLeft = rect.right - effectiveW;
    } else if (align === "start") {
      desiredLeft = rect.left;
    } else {
      desiredLeft =
        effectiveW > rect.width + 1 &&
        (rect.left + effectiveW > vw - PAD * 2 || rect.right > vw * 0.6)
          ? rect.right - effectiveW
          : rect.left;
    }
    const left = Math.min(Math.max(desiredLeft, PAD), Math.max(PAD, vw - effectiveW - PAD));
    const top = rect.bottom + GAP;
    const bottom = Math.max(PAD, vh - rect.top + GAP);
    const minWidth = rect.width;

    setCoords((prev) =>
      prev.left === left &&
      prev.top === top &&
      prev.bottom === bottom &&
      prev.minWidth === minWidth &&
      prev.maxWidth === maxWidth &&
      prev.maxListHeight === maxListHeight
        ? prev
        : { left, top, bottom, minWidth, maxWidth, maxListHeight },
    );
  }, [align, ctx.placement, ctx.triggerId, open, panelRef, setPlacement, triggerRef]);

  useLayoutEffect(() => {
    if (!present) return;
    updatePosition();
    const trigger = triggerRef.current ?? document.getElementById(ctx.triggerId);
    const node = panelRef.current;
    const observer = new ResizeObserver(updatePosition);
    if (trigger) observer.observe(trigger);
    if (node) observer.observe(node);
    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [present, open, ctx.rows.length, align, ctx.triggerId, panelRef, triggerRef, updatePosition]);

  const isTop = ctx.placement === "top";
  const panelRadius =
    ctx.rounded === "sm"
      ? 8
      : ctx.rounded === "md"
        ? 10
        : ctx.rounded === "lg"
          ? 12
          : PANEL_RADIUS;

  // Reveal a full-size panel from its near edge. No ancestor scales the list,
  // so rows, borders and shadow keep their natural thickness. The clip and
  // corner writes can paint; only the gap uses a transform. All read one
  // progress value, with no animated layout properties.
  const ready = height > 0 && !reduce;
  const fromY = ready ? (isTop ? GAP : -GAP) : 0;
  const detach = useTransform(progress, [0.4, 1], [0, 1]);
  const y = useTransform(detach, (d) => lerp(fromY, 0, d));
  const nearRadius = useTransform(detach, (d) => (ready ? panelRadius * d : panelRadius));
  const borderRadius = useTransform(nearRadius, (near) =>
    isTop
      ? `${panelRadius}px ${panelRadius}px ${near}px ${near}px`
      : `${near}px ${near}px ${panelRadius}px ${panelRadius}px`,
  );
  const clipPath = useTransform([progress, nearRadius], ([p, near]: number[]) => {
    if (!ready) return "none";
    // Clamp overshoot so the clip never extends into the trigger or exposes
    // overflowing children. At rest remove it so the native shadow is whole.
    const reveal = Math.min(1, Math.max(0, p));
    if (reveal === 1) return "none";
    const hidden = Math.max(0, (height - LIP) * (1 - reveal));
    const inset = isTop ? `${hidden}px 0 0 0` : `0 0 ${hidden}px 0`;
    const corners = isTop
      ? `${panelRadius}px ${panelRadius}px ${near}px ${near}px`
      : `${near}px ${near}px ${panelRadius}px ${panelRadius}px`;
    return `inset(${inset} round ${corners})`;
  });
  // The surface materialises over its first frames rather than popping in as
  // a lip; with reduced motion the fade is the whole entrance.
  const opacity = useTransform(progress, reduce ? [0, 1] : [0, 0.12], [0, 1]);

  const panel = (
    <motion.div
      ref={panelRef}
      id={ctx.listId}
      role="listbox"
      aria-labelledby={ctx.triggerId}
      aria-hidden={!open}
      inert={!open}
      onKeyDown={(event) => {
        // Set before the key moves the active option, so its highlight jumps.
        setGlide(false);
        // Tab leaves the list from the trigger, so focus moves on to the
        // control after the select rather than into the closing panel.
        if (event.key === "Tab") ctx.close(false, true);
        else onKeyDown(event);
      }}
      onPointerMove={(event) => {
        if (event.pointerType !== "touch") setGlide(true);
      }}
      style={{
        left: present ? coords.left : 0,
        top: present ? (isTop ? undefined : coords.top) : 0,
        bottom: present && isTop ? coords.bottom : undefined,
        minWidth: present && coords.minWidth > 0 ? coords.minWidth : undefined,
        maxWidth: present && coords.maxWidth > 0 ? coords.maxWidth : undefined,
        visibility: present ? undefined : "hidden",
        maxHeight: present ? undefined : 0,
        borderWidth: present ? undefined : 0,
        y,
        clipPath,
        borderRadius,
        opacity,
        pointerEvents: open ? "auto" : "none",
      }}
      // Portal to document.body so backdrop-filter glass cards never clip or
      // occlude the open menu; flush against the trigger then separates.
      className={cn(
        "fixed z-[9999] overflow-hidden border border-border bg-popover backdrop-blur-xl shadow-[0_14px_36px_-10px_rgb(0_0_0/0.42)]",
        className,
      )}
    >
      <ActiveOptionContext.Provider value={active}>
        <motion.div
          initial={false}
          animate={open ? "show" : "hidden"}
          style={{ maxHeight: coords.maxListHeight }}
          className="overflow-y-auto subtle-scroll p-1.5"
        >
          {children}
        </motion.div>
      </ActiveOptionContext.Provider>
    </motion.div>
  );

  return typeof document !== "undefined" ? createPortal(panel, document.body) : panel;
}

export interface SelectItemProps {
  /** Value reported when this option is picked. */
  value: string;
  /** Prevents picking this option. Default: false */
  disabled?: boolean;
  /** Classes merged onto the option button. */
  className?: string;
  children: ReactNode;
}

export function SelectItem({
  value,
  disabled = false,
  className,
  children,
}: SelectItemProps) {
  const ctx = useSelectContext("SelectItem");
  const { activeId, glide, setActive } = useContext(ActiveOptionContext);
  const selected = ctx.value === value;
  const active = activeId === value;
  const label = typeof children === "string" ? children : value;

  useLayoutEffect(() => {
    ctx.register(value, label, disabled);
  }, [ctx.register, value, label, disabled]);
  useLayoutEffect(() => () => ctx.unregister(value), [ctx.unregister, value]);

  return (
    <motion.div custom={ctx.instant} variants={ctx.reduce ? undefined : ITEM_VARIANTS}>
      <button
        type="button"
        role="option"
        aria-selected={selected}
        disabled={disabled}
        // One tab stop: the active option, which focus follows while open.
        tabIndex={active ? 0 : -1}
        data-listbox-id={value}
        // A resting pointer makes this the active option, so the highlight
        // follows the mouse the same way it follows the arrow keys.
        onPointerMove={(event) => {
          if (event.pointerType !== "touch" && !disabled && !active) setActive(value);
        }}
        // Enter or Space on the option (`detail` 0) closes without folding.
        onClick={(event) => ctx.select(value, event.detail === 0)}
        className={cn(
          MENU_ITEM_CLASS,
          "justify-between gap-2 text-foreground",
          "disabled:pointer-events-none disabled:opacity-50",
          className,
        )}
      >
        {/* One highlight for the whole list: it glides after the pointer and
            jumps after a key. The selected option is marked by its check. */}
        {active && !disabled ? (
          <MenuItemHighlight
            layoutId={`${ctx.listId}-highlight`}
            reduce={ctx.reduce}
            instant={!glide}
          />
        ) : null}
        <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
        {selected ? <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> : null}
      </button>
    </motion.div>
  );
}
