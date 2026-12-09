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
  const progress = useMotionValue(0);
  const animRef = useRef<ReturnType<typeof animate> | null>(null);
  const completedRef = useRef(false);

  const cancelHold = useCallback(() => {
    setHolding(false);
    animRef.current?.stop();
    animRef.current = null;
    if (!completedRef.current) {
      animate(progress, 0, { duration: reduced ? 0 : 0.18, ease: 'easeOut' });
    }
  }, [progress, reduced]);

  const startHold = useCallback(() => {
    if (disabled || loading || succeeded) return;
    completedRef.current = false;
    setHolding(true);
    try { navigator.vibrate?.(8); } catch { /* noop */ }
    animRef.current?.stop();
    const duration = reduced ? 0.15 : holdDurationMs / 1000;
    animRef.current = animate(progress, 1, {
      duration,
      ease: 'linear',
      onComplete: () => {
        completedRef.current = true;
        setHolding(false);
        try { navigator.vibrate?.([14, 24, 18]); } catch { /* noop */ }
        onConfirm();
      },
    });
  }, [disabled, holdDurationMs, loading, onConfirm, progress, reduced, succeeded]);

  useEffect(() => () => animRef.current?.stop(), []);

  return (
    <motion.button
      type="button"
      data-testid={testId}
      disabled={disabled || loading || succeeded}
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
      whileTap={reduced || disabled || loading ? undefined : { scale: 0.98 }}
      className={`relative overflow-hidden select-none min-h-[46px] px-5 rounded-2xl font-bold text-sm text-white cta-pink-surface shadow-[0_12px_28px_-10px_rgba(255,23,108,0.65)] disabled:opacity-55 disabled:pointer-events-none cursor-pointer flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-page)] ${className}`}
    >
      <motion.span
        aria-hidden="true"
        className="absolute inset-0 bg-white/25 origin-left pointer-events-none"
        style={{ scaleX: progress }}
      />
      <span className="relative z-10 inline-flex items-center gap-2">
        {loading ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>{loadingLabel}</span>
          </>
        ) : succeeded ? (
          <>
            <motion.span
              initial={reduced ? false : { scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={springs.springBouncy}
            >
              <Check className="w-4 h-4 stroke-[2.75]" />
            </motion.span>
            <span>{succeededLabel}</span>
          </>
        ) : (
          <span>{holding ? holdingLabel : label}</span>
        )}
      </span>
    </motion.button>
  );
}

/**
 * Animated paper receipt that prints/slides out smoothly on purchase or gift completion.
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
    <motion.div
      data-testid={testId}
      initial={reduced ? false : { opacity: 0, y: -18, scaleY: 0.86 }}
      animate={{ opacity: 1, y: 0, scaleY: 1 }}
      transition={
        reduced
          ? { duration: 0 }
          : { duration: 0.48, ease: easings.easeOutExpo }
      }
      style={{ transformOrigin: 'top center' }}
      className={`relative rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-[0_14px_34px_-14px_rgba(15,23,42,0.22)] overflow-hidden ${className}`}
    >
      <div
        aria-hidden="true"
        className="h-1.5 w-full bg-gradient-to-r from-[#FF176C] via-[#FF5EA4] to-[#7C3AED]"
      />
      <div className="p-4 sm:p-5">{children}</div>
      <div
        aria-hidden="true"
        className="h-2 w-full opacity-35"
        style={{
          backgroundImage:
            'radial-gradient(circle at 6px 0px, transparent 4px, var(--border-subtle) 4.5px, transparent 5px)',
          backgroundSize: '12px 6px',
          backgroundRepeat: 'repeat-x',
        }}
      />
    </motion.div>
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
          initial={reduced ? false : { opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? undefined : { opacity: 0, y: -4 }}
          transition={{ duration: 0.2, ease: easings.easeOutExpo }}
          className={`flex items-center justify-center gap-1.5 rounded-xl bg-[var(--bg-raised)] border border-[var(--border-subtle)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] ${className}`}
        >
          <Info className="w-3.5 h-3.5 shrink-0 text-[#E10B5C] dark:text-[#FF66A8]" />
          <span>{reason}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Sticker peel badge that curls/peels into place on reveal or tap.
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
      initial={reduced ? false : { opacity: 0, scale: 0.72, rotate: -10, y: -6 }}
      animate={{
        opacity: 1,
        scale: peeled ? 1.06 : 1,
        rotate: peeled ? -2 : -5,
        y: 0,
      }}
      whileHover={reduced ? undefined : { scale: 1.06, rotate: -2 }}
      whileTap={reduced ? undefined : { scale: 0.96 }}
      transition={springs.springBouncy}
      className={`relative inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-br from-[#FF176C] to-[#7C3AED] px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-white shadow-[0_8px_18px_-6px_rgba(255,23,108,0.65)] cursor-pointer select-none ${className}`}
    >
      <span>{label}</span>
      <span
        aria-hidden="true"
        className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-white/40 rounded-tl-md"
        style={{ clipPath: 'polygon(100% 0, 0 100%, 100% 100%)' }}
      />
    </motion.button>
  );
}
