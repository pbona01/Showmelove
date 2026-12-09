import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  type HTMLMotionProps,
  type MotionProps,
} from 'motion/react';
import { Check, Copy, Info, Loader2 } from 'lucide-react';
import {
  durations,
  easings,
  floatAnimation,
  pulseAnimation,
  shimmerAnimation,
  springs,
  usePrefersReducedMotion,
} from '../../lib/animation';

export function createPressableProps(reduced = false): MotionProps {
  return reduced
    ? { transition: { duration: 0 } }
    : { whileHover: { y: -1, scale: 1.01 }, whileTap: { scale: 0.965 }, transition: springs.springSnappy };
}

export interface PressableProps extends HTMLMotionProps<'button'> {
  children: ReactNode;
}

export function Pressable({ children, className = '', disabled, ...props }: PressableProps) {
  const reduced = usePrefersReducedMotion();
  return (
    <motion.button
      {...createPressableProps(reduced || disabled)}
      {...props}
      disabled={disabled}
      className={`focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-page)] disabled:pointer-events-none ${className}`}
    >
      {children}
    </motion.button>
  );
}

export function Magnetic({
  children,
  className = '',
  strength = 0.16,
}: {
  children: ReactNode;
  className?: string;
  strength?: number;
}) {
  const reduced = usePrefersReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const springX = useSpring(x, { stiffness: 260, damping: 24, mass: 0.45 });
  const springY = useSpring(y, { stiffness: 260, damping: 24, mass: 0.45 });

  return (
    <motion.div
      style={reduced ? undefined : { x: springX, y: springY }}
      onPointerMove={(event) => {
        if (reduced || event.pointerType === 'touch') return;
        const rect = event.currentTarget.getBoundingClientRect();
        x.set((event.clientX - rect.left - rect.width / 2) * strength);
        y.set((event.clientY - rect.top - rect.height / 2) * strength);
      }}
      onPointerLeave={() => { x.set(0); y.set(0); }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export type RevealType = 'fade' | 'slide-up' | 'slide-right' | 'scale' | 'blur';

export function createRevealProps(type: RevealType = 'slide-up', reduced = false): MotionProps {
  const initialByType: Record<RevealType, MotionProps['initial']> = {
    fade: { opacity: 0 },
    'slide-up': { opacity: 0, y: 18 },
    'slide-right': { opacity: 0, x: -18 },
    scale: { opacity: 0, scale: 0.94 },
    blur: { opacity: 0, filter: 'blur(10px)' },
  };
  if (reduced) return { initial: false, transition: { duration: 0 } };
  return {
    initial: initialByType[type],
    whileInView: { opacity: 1, x: 0, y: 0, scale: 1, filter: 'blur(0px)' },
    viewport: { once: true, amount: 0.15 },
    transition: { ...springs.springGentle, opacity: { duration: durations.slow, ease: easings.easeOutExpo } },
  };
}

export function Reveal({ children, type = 'slide-up', className = '' }: { children: ReactNode; type?: RevealType; className?: string }) {
  const reduced = usePrefersReducedMotion();
  return <motion.div {...createRevealProps(type, reduced)} className={className}>{children}</motion.div>;
}

export function createFloatingProps(reduced = false): MotionProps {
  return reduced ? {} : floatAnimation;
}

export function Floating({ children, className = '' }: { children: ReactNode; className?: string }) {
  const reduced = usePrefersReducedMotion();
  return <motion.div {...createFloatingProps(reduced)} className={className}>{children}</motion.div>;
}

export function createPulseProps(reduced = false): MotionProps {
  return reduced ? {} : pulseAnimation;
}

export function Pulse({ children, className = '' }: { children: ReactNode; className?: string }) {
  const reduced = usePrefersReducedMotion();
  return <motion.div {...createPulseProps(reduced)} className={className}>{children}</motion.div>;
}

export function createShimmerProps(reduced = false): MotionProps {
  return reduced ? {} : shimmerAnimation;
}

export function Shimmer({ className = '' }: { className?: string }) {
  const reduced = usePrefersReducedMotion();
  return (
    <div aria-hidden="true" className={`relative overflow-hidden bg-[var(--bg-raised)] ${className}`}>
      <motion.span
        {...createShimmerProps(reduced)}
        className="absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/45 dark:via-white/10 to-transparent skew-x-[-18deg]"
      />
    </div>
  );
}

export function useCounterAnimation(value: number, duration = durations.slower): number {
  const reduced = usePrefersReducedMotion();
  const motionValue = useMotionValue(value);
  const rounded = useTransform(motionValue, (latest) => Math.round(latest));
  const [display, setDisplay] = useState(value);
  useEffect(() => rounded.on('change', setDisplay), [rounded]);
  useEffect(() => {
    if (reduced) { motionValue.set(value); return; }
    const controls = animate(motionValue, value, { duration, ease: easings.easeOutExpo });
    return () => controls.stop();
  }, [duration, motionValue, reduced, value]);
  return display;
}

export function Counter({ value, formatter = (number) => number.toLocaleString() }: { value: number; formatter?: (value: number) => string }) {
  return <span className="tabular-nums">{formatter(useCounterAnimation(value))}</span>;
}

export interface AnimatedTab<T extends string> { id: T; label: string; }

export function AnimatedTabs<T extends string>({
  tabs,
  value,
  onChange,
  label = 'View',
  className = '',
}: {
  tabs: readonly AnimatedTab<T>[];
  value: T;
  onChange: (value: T) => void;
  label?: string;
  className?: string;
}) {
  const layoutId = useId();
  const reduced = usePrefersReducedMotion();
  return (
    <div role="tablist" aria-label={label} className={`inline-flex rounded-2xl bg-[var(--bg-raised)] border border-[var(--border-subtle)] p-1 ${className}`}>
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button key={tab.id} role="tab" aria-selected={active} type="button" onClick={() => onChange(tab.id)} className="relative min-h-9 px-4 rounded-xl text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]">
            {active && <motion.span layoutId={reduced ? undefined : layoutId} className="absolute inset-0 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] shadow-sm" transition={springs.springSnappy} />}
            <span className={`relative z-10 ${active ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'}`}>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean }) {
  const reduced = usePrefersReducedMotion();
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} className={`relative h-8 w-[52px] rounded-full p-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] disabled:opacity-50 ${checked ? 'bg-[var(--accent-primary)]' : 'bg-[var(--border-strong)]'}`}>
      <motion.span aria-hidden="true" className="block size-6 rounded-full bg-white shadow-md" animate={{ x: checked ? 20 : 0 }} transition={reduced ? { duration: 0 } : springs.springSnappy} />
    </button>
  );
}

export function ProgressRing({ value, size = 48, strokeWidth = 4, label }: { value: number; size?: number; strokeWidth?: number; label?: string }) {
  const reduced = usePrefersReducedMotion();
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const normalized = Math.min(1, Math.max(0, value));
  return (
    <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(normalized * 100)} className="relative inline-grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--border-subtle)" strokeWidth={strokeWidth} />
        <motion.circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--accent-primary)" strokeLinecap="round" strokeWidth={strokeWidth} strokeDasharray={circumference} initial={reduced ? false : { strokeDashoffset: circumference }} animate={{ strokeDashoffset: circumference * (1 - normalized) }} transition={reduced ? { duration: 0 } : springs.springGentle} />
      </svg>
      <span className="absolute text-[10px] font-bold tabular-nums">{Math.round(normalized * 100)}%</span>
    </span>
  );
}

export function TiltCard({ children, className = '', maxTilt = 5, ...props }: { children: ReactNode; className?: string; maxTilt?: number } & HTMLMotionProps<'div'>) {
  const reduced = usePrefersReducedMotion();
  const rotateX = useMotionValue(0);
  const rotateY = useMotionValue(0);
  const springX = useSpring(rotateX, springs.springGentle);
  const springY = useSpring(rotateY, springs.springGentle);
  return (
    <motion.div
      {...props}
      style={reduced ? undefined : { rotateX: springX, rotateY: springY, transformPerspective: 800 }}
      onPointerMove={(event) => {
        props.onPointerMove?.(event);
        if (reduced || event.pointerType === 'touch') return;
        const rect = event.currentTarget.getBoundingClientRect();
        rotateY.set(((event.clientX - rect.left) / rect.width - 0.5) * maxTilt * 2);
        rotateX.set(-((event.clientY - rect.top) / rect.height - 0.5) * maxTilt * 2);
      }}
      onPointerLeave={(event) => { props.onPointerLeave?.(event); rotateX.set(0); rotateY.set(0); }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * Hold-to-confirm tactile CTA for high-stakes actions like bank payouts.
 * Fills a GPU-composited progress bar while held and triggers subtle haptics.
 */
export function HoldToConfirmButton({
  onConfirm,
  label = 'Hold to confirm',
  holdingLabel = 'Keep holding…',
  loading = false,
  loadingLabel = 'Processing…',
  succeeded = false,
  succeededLabel = 'Confirmed',
  holdDurationMs = 1350,
  disabled = false,
  className = '',
  'data-testid': testId,
}: {
  onConfirm: () => void;
  label?: string;
  holdingLabel?: string;
  loading?: boolean;
  loadingLabel?: string;
  succeeded?: boolean;
  succeededLabel?: string;
  holdDurationMs?: number;
  disabled?: boolean;
  className?: string;
  'data-testid'?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [holding, setHolding] = useState(false);
  const [localDone, setLocalDone] = useState(false);
  const progress = useMotionValue(0);
  const animRef = useRef<ReturnType<typeof animate> | null>(null);
  const completedRef = useRef(false);

  const isDone = succeeded || localDone;

  const cancelHold = useCallback(() => {
    setHolding(false);
    animRef.current?.stop();
    animRef.current = null;
    if (!completedRef.current) {
      animate(progress, 0, { duration: reduced ? 0 : 0.24, ease: [0.16, 1, 0.3, 1] });
    }
  }, [progress, reduced]);

  const startHold = useCallback(() => {
    if (disabled || loading || isDone) return;
    completedRef.current = false;
    setHolding(true);
    try { navigator.vibrate?.(10); } catch { /* noop */ }
    animRef.current?.stop();
    const duration = reduced ? 0.15 : holdDurationMs / 1000;
    animRef.current = animate(progress, 1, {
      duration,
      ease: 'linear',
      onComplete: () => {
        completedRef.current = true;
        setHolding(false);
        setLocalDone(true);
        try { navigator.vibrate?.([16, 24, 22]); } catch { /* noop */ }
        onConfirm();
      },
    });
  }, [disabled, holdDurationMs, isDone, loading, onConfirm, progress, reduced]);

  useEffect(() => () => animRef.current?.stop(), []);

  return (
    <motion.button
      type="button"
      data-testid={testId}
      disabled={disabled || loading || isDone}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          cancelHold();
        }
      }}
      animate={
        isDone
          ? { scale: [1, 1.03, 1] }
          : holding
            ? { scale: 0.975 }
            : { scale: 1 }
      }
      transition={springs.springSnappy}
      className={`relative overflow-hidden select-none min-h-[48px] px-5 rounded-full font-bold text-sm text-white disabled:opacity-55 disabled:pointer-events-none cursor-pointer flex items-center justify-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-page)] ${
        isDone
          ? 'bg-gradient-to-b from-[#16A34A] to-[#087F56] shadow-[0_12px_28px_-8px_rgba(8,127,86,0.6),inset_0_1px_1px_rgba(255,255,255,0.4)]'
          : 'bg-gradient-to-b from-[#FF2E7E] to-[#D60A54] shadow-[0_14px_30px_-10px_rgba(255,23,108,0.7),inset_0_1px_1px_rgba(255,255,255,0.42)]'
      } ${className}`}
    >
      {/* Tactile liquid fill */}
      {!isDone && (
        <motion.span
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-white/30 via-white/25 to-white/40 origin-left pointer-events-none"
          style={{ scaleX: progress }}
        />
      )}
      <span className="relative z-10 inline-flex items-center gap-2">
        {loading ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>{loadingLabel}</span>
          </>
        ) : isDone ? (
          <>
            <motion.span
              initial={reduced ? false : { scale: 0, rotate: -35 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={springs.springBouncy}
            >
              <Check className="w-4 h-4 stroke-[3]" />
            </motion.span>
            <span>{succeededLabel}</span>
          </>
        ) : (
          <>
            <span>{holding ? holdingLabel : label}</span>
            {holding && !reduced && (
              <span className="w-3.5 h-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin" />
            )}
          </>
        )}
      </span>
    </motion.button>
  );
}

/**
 * Thermal printer-slot receipt animation: emerges realistically from a dark slot
 * at 1.25s with paper texture, shadow depth, barcode, and serrated zigzag edge.
 */
export function ReceiptPrintCard({
  children,
  className = '',
  'data-testid': testId,
}: {
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
}) {
  const reduced = usePrefersReducedMotion();
  return (
    <div data-testid={testId} className={`relative pt-2.5 ${className}`}>
      {/* Recessed printer slot */}
      <div
        aria-hidden="true"
        className="relative z-20 mx-auto h-3.5 w-[96%] rounded-full bg-gradient-to-b from-zinc-950 via-zinc-800 to-zinc-700 shadow-[inset_0_3px_6px_rgba(0,0,0,0.85),0_1px_0_rgba(255,255,255,0.18)] border border-white/10"
      />
      {/* Clip mask so paper feeds out from inside the slot */}
      <div className="relative z-10 -mt-1.5 overflow-hidden px-1.5 pb-4">
        <motion.div
          initial={reduced ? false : { y: '-102%', opacity: 0.4 }}
          animate={{ y: '0%', opacity: 1 }}
          transition={
            reduced
              ? { duration: 0 }
              : { duration: 1.25, ease: [0.22, 1, 0.36, 1] }
          }
          className="relative rounded-b-sm bg-[#FCF9F2] dark:bg-[#191822] text-[var(--text-primary)] border-x border-t border-black/10 dark:border-white/10 shadow-[0_18px_36px_-12px_rgba(0,0,0,0.38)]"
        >
          {/* Subtle top slot shadow on the emerging paper */}
          <div
            aria-hidden="true"
            className="h-3 w-full bg-gradient-to-b from-black/20 to-transparent pointer-events-none"
          />
          <div className="px-4 pb-3 pt-1 font-mono text-xs">{children}</div>
          {/* Dashed thermal divider + mini barcode */}
          <div className="px-4 pb-3 space-y-2">
            <div className="border-t border-dashed border-black/20 dark:border-white/15" />
            <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-secondary)]">
              <span>SHOWMELOVE · VERIFIED</span>
              <span className="tracking-widest">|||| ||| || ||||</span>
            </div>
          </div>
          {/* Serrated zigzag paper edge */}
          <div
            aria-hidden="true"
            className="h-2.5 w-full bg-[#FCF9F2] dark:bg-[#191822]"
            style={{
              clipPath:
                'polygon(0% 0%, 3% 100%, 6% 0%, 9% 100%, 12% 0%, 15% 100%, 18% 0%, 21% 100%, 24% 0%, 27% 100%, 30% 0%, 33% 100%, 36% 0%, 39% 100%, 42% 0%, 45% 100%, 48% 0%, 51% 100%, 54% 0%, 57% 100%, 60% 0%, 63% 100%, 66% 0%, 69% 100%, 72% 0%, 75% 100%, 78% 0%, 81% 100%, 84% 0%, 87% 100%, 90% 0%, 93% 100%, 96% 0%, 100% 100%, 100% 0%)',
            }}
          />
        </motion.div>
      </div>
    </div>
  );
}

/**
 * Copy button that morphs from Copy -> ✓ Copied with a spring pop.
 */
export function CopyFeedbackButton({
  textToCopy,
  label = 'Copy',
  copiedLabel = 'Copied',
  onCopied,
  className = '',
  'data-testid': testId,
}: {
  textToCopy: string;
  label?: string;
  copiedLabel?: string;
  onCopied?: () => void;
  className?: string;
  'data-testid'?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(textToCopy);
    } catch {
      // Fallback handled silently
    }
    setCopied(true);
    try { navigator.vibrate?.(10); } catch { /* noop */ }
    onCopied?.();
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <motion.button
      type="button"
      data-testid={testId}
      onClick={handleCopy}
      whileTap={reduced ? undefined : { scale: 0.95 }}
      className={`inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
        copied
          ? 'bg-[#087F56]/15 text-[#087F56] dark:bg-[#24C888]/20 dark:text-[#24C888] border border-[#087F56]/30 dark:border-[#24C888]/35'
          : 'bg-[var(--bg-card)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
      } ${className}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        {copied ? (
          <motion.span
            key="copied"
            initial={reduced ? false : { opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={springs.springSnappy}
            className="inline-flex items-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>{copiedLabel}</span>
          </motion.span>
        ) : (
          <motion.span
            key="copy"
            initial={reduced ? false : { opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.85 }}
            transition={{ duration: 0.14 }}
            className="inline-flex items-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{label}</span>
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

/**
 * Shakes its children horizontally whenever `errorKey` changes to a non-empty value.
 */
export function ShakeOnError({
  errorKey,
  children,
  className = '',
}: {
  errorKey: string | number | boolean | null | undefined;
  children: ReactNode;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [shakeCount, setShakeCount] = useState(0);
  const prevRef = useRef<typeof errorKey>(null);

  useEffect(() => {
    if (errorKey && errorKey !== prevRef.current) {
      setShakeCount((c) => c + 1);
      try { navigator.vibrate?.([18, 25, 18]); } catch { /* noop */ }
    }
    prevRef.current = errorKey;
  }, [errorKey]);

  return (
    <motion.div
      key={shakeCount}
      animate={
        !reduced && shakeCount > 0
          ? { x: [0, -8, 8, -6, 6, -3, 3, 0] }
          : undefined
      }
      transition={{ duration: 0.42, ease: 'easeOut' }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * Inline explanation pill shown below a disabled CTA ("Why It's Gray").
 */
export function DisabledHintPill({
  reason,
  visible,
  className = '',
}: {
  reason: string;
  visible: boolean;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  return (
    <AnimatePresence>
      {visible && reason && (
        <motion.div
          initial={reduced ? false : { opacity: 0, y: -6, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduced ? undefined : { opacity: 0, y: -4, scale: 0.96 }}
          transition={springs.springSnappy}
          className={`flex items-center justify-center gap-1.5 rounded-xl bg-zinc-900/95 dark:bg-zinc-800/95 border border-white/10 px-3 py-1.5 text-[11px] font-medium text-white shadow-[0_10px_24px_-8px_rgba(0,0,0,0.45)] ${className}`}
        >
          <Info className="w-3.5 h-3.5 shrink-0 text-[#FF5EA4]" />
          <span>{reason}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Elastic heart pop with mini radiating burst particles on tap/hover.
 */
export function HeartPopBurst({
  children,
  burstKey,
}: {
  children: ReactNode;
  burstKey?: number;
}) {
  const reduced = usePrefersReducedMotion();
  const dirs = [
    { x: -12, y: -14 },
    { x: 12, y: -14 },
    { x: 0, y: -18 },
    { x: -15, y: 3 },
    { x: 15, y: 3 },
  ];
  return (
    <span className="relative inline-flex items-center justify-center">
      <motion.span
        className="inline-flex"
        whileHover={reduced ? undefined : { scale: 1.25 }}
        whileTap={reduced ? undefined : { scale: 1.45 }}
        transition={springs.springBouncy}
      >
        {children}
      </motion.span>
      {!reduced && burstKey && burstKey > 0 ? (
        <span key={burstKey} aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
          {dirs.map((d, i) => (
            <motion.span
              key={i}
              initial={{ opacity: 1, x: 0, y: 0, scale: 0.5 }}
              animate={{ opacity: 0, x: d.x, y: d.y, scale: 1.1 }}
              transition={{ duration: 0.5, ease: easings.easeOutExpo }}
              className="absolute text-[9px] text-[#FF2385]"
            >
              ♥
            </motion.span>
          ))}
        </span>
      ) : null}
    </span>
  );
}

/**
 * 3D Sticker peel badge with glossy sheen sweep and perspective lift.
 */
export function StickerPeelBadge({
  label = 'CLAIMED',
  className = '',
}: {
  label?: string;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [peeled, setPeeled] = useState(false);
  return (
    <motion.button
      type="button"
      onClick={() => setPeeled((p) => !p)}
      initial={reduced ? false : { opacity: 0, scale: 0.55, rotateX: 35, rotateZ: -14, y: -12 }}
      animate={{
        opacity: 1,
        scale: peeled ? 1.1 : 1,
        rotateX: peeled ? 18 : 0,
        rotateY: peeled ? -12 : 0,
        rotateZ: peeled ? 2 : -4,
        y: peeled ? -3 : 0,
      }}
      whileHover={reduced ? undefined : { scale: 1.08, rotateZ: 0, y: -2 }}
      whileTap={reduced ? undefined : { scale: 0.94 }}
      transition={springs.springBouncy}
      style={{ transformPerspective: 500, transformStyle: 'preserve-3d' }}
      className={`relative overflow-hidden inline-flex items-center gap-1.5 rounded-full bg-gradient-to-br from-[#FF2A85] via-[#E10B5C] to-[#7C3AED] px-3.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-white shadow-[0_12px_24px_-6px_rgba(255,23,108,0.65),inset_0_1px_1px_rgba(255,255,255,0.55)] cursor-pointer select-none ${className}`}
    >
      {!reduced && (
        <motion.span
          aria-hidden="true"
          initial={{ x: '-120%' }}
          animate={{ x: '220%' }}
          transition={{ duration: 1.4, delay: 0.35, ease: 'easeInOut' }}
          className="absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/40 to-transparent skew-x-[-20deg] pointer-events-none"
        />
      )}
      <span className="relative z-10">{label}</span>
      <span
        aria-hidden="true"
        className="absolute bottom-0 right-1 w-3 h-3 bg-white/45 rounded-tl-md shadow-sm"
        style={{ clipPath: 'polygon(100% 0, 0 100%, 100% 100%)' }}
      />
    </motion.button>
  );
}
