import { animate, type LegacyAnimationControls, type MotionValue } from 'motion/react';

type Element = {
  getVariant(name: string): unknown;
  getProps(): { custom?: unknown; transition?: Record<string, unknown> };
  readValue(name: string): unknown;
  getValue(name: string, initial?: unknown): MotionValue;
  values: Map<string, MotionValue>;
  variantChildren?: Set<Element>;
};
type Track = { animation: ReturnType<typeof animate>; delay: number; duration: number; value: MotionValue; from: unknown; to: unknown };
export type TimelinePhase = { tracks: Track[]; duration: number };
const subscribers = new WeakMap<LegacyAnimationControls, Set<Element>>();

export function captureControls(control: LegacyAnimationControls) {
  if (subscribers.has(control)) return;
  const elements = new Set<Element>();
  subscribers.set(control, elements);
  const original = control.subscribe.bind(control);
  control.subscribe = ((element: Element) => {
    elements.add(element);
    const unsubscribe = original(element as never);
    return () => { elements.delete(element); unsubscribe(); };
  }) as typeof control.subscribe;
}

export function createPhase(controls: LegacyAnimationControls[], names: string[]): TimelinePhase {
  const tracks: Track[] = [];
  const visited = new Set<Element>();
  const visit = (element: Element, name: string, offset = 0) => {
    if (visited.has(element)) return;
    visited.add(element);
    let target = element.getVariant(name) as any;
    if (typeof target === 'function') {
      const current = Object.fromEntries([...element.values].map(([key, value]) => [key, value.get()]));
      const velocity = Object.fromEntries([...element.values].map(([key, value]) => [key, value.getVelocity()]));
      target = target(element.getProps().custom, current, velocity);
    }
    if (target) {
      const { transition = element.getProps().transition ?? {}, transitionEnd, ...values } = target;
      for (const [key, value] of Object.entries(values)) {
        const motionValue = element.getValue(key, element.readValue(key) ?? (Array.isArray(value) ? value[0] : value));
        const options = { ...transition, ...(transition[key] ?? transition.default ?? {}) };
        const delay = offset + (options.delay ?? 0);
        // A animação roda num valor próprio e copia o resultado para o valor do elemento.
        // No motion 15, animar o mesmo MotionValue em outra fase interrompe esta animação
        // de vez, e o seek de volta para uma fase anterior deixaria de escrever no valor.
        // Read before animate(): it may already write the first keyframe.
        const from = motionValue.get();
        const animation = animate(from as any, value as any, { ...options, onUpdate: (latest: unknown) => motionValue.set(latest), delay: 0, repeat: options.repeat === Infinity ? 0 : options.repeat, autoplay: false, driver: update => ({ start: () => update(0), stop: () => {}, now: () => 0 }) });
        const duration = animation.duration * ((options.repeat ?? 0) === Infinity ? 1 : 1 + (options.repeat ?? 0)) + (options.repeatDelay ?? 0) * (Number.isFinite(options.repeat) ? options.repeat : 0);
        tracks.push({ animation, delay, duration, value: motionValue, from, to: Array.isArray(value) ? value[value.length - 1] : value });
      }
    }
    const children = [...(element.variantChildren ?? [])];
    const transition = target?.transition ?? {};
    // Motion's own delay affects this element, not its descendants.
    // Children inherit only delayChildren/staggerChildren orchestration.
    children.forEach((child, index) => visit(child, name, offset + (transition.delayChildren ?? 0) + (transition.staggerChildren ?? 0) * (transition.staggerDirection === -1 ? children.length - 1 - index : index)));
  };
  controls.forEach((control, index) => subscribers.get(control)?.forEach(element => visit(element, names[index] ?? names[0] ?? '')));
  return { tracks, duration: Math.max(0, ...tracks.map(track => track.delay + track.duration)) };
}

export function seekPhase(phase: TimelinePhase, time: number) {
  for (const track of phase.tracks) track.animation.time = Math.max(0, Math.min(track.duration, time - track.delay));
}

export async function playPhase(phase: TimelinePhase, reverse: boolean, signal: AbortSignal) {
  if (signal.aborted) return;
  seekPhase(phase, reverse ? phase.duration : 0);
  if (!phase.duration) return;
  await new Promise<void>(resolve => {
    const finish = () => { signal.removeEventListener('abort', abort); resolve(); };
    let clock: ReturnType<typeof animate> | undefined;
    const abort = () => { clock?.stop(); finish(); };
    clock = animate(reverse ? phase.duration : 0, reverse ? 0 : phase.duration, {
      duration: phase.duration, ease: 'linear', onUpdate: time => seekPhase(phase, time), onComplete: finish,
    });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

// A full turn lands on the same drawing, so 360deg counts as rest.
const pose = (value: unknown) => String(value).replace(/rotate\(\s*(-?[\d.]+)deg\)/g, (_, deg) => `rotate(${Number(deg) % 360}deg)`);

/** Whether playing the phases forward leaves the icon drawn as it was before. */
export function endsAtRest(phases: TimelinePhase[]) {
  const moves = new Map<MotionValue, { from: unknown; to: unknown }>();
  for (const phase of phases) for (const { value, from, to } of phase.tracks) moves.set(value, { from: moves.get(value)?.from ?? from, to });
  return [...moves.values()].every(({ from, to }) => pose(from) === pose(to) || (typeof from === 'number' && typeof to === 'number' && Math.abs(to - from) === 360));
}

/**
 * Glides every animated value from the interrupted frame straight back to where it started.
 * Each value takes as long to return as it takes to play on hover, so both move at the same pace.
 */
export async function rewindPhases(phases: TimelinePhase[], signal: AbortSignal) {
  if (signal.aborted) return;
  // Stopping may write the paused frame once more, so do it before moving anything.
  disposePhases(phases);
  const origins = new Map<MotionValue, { from: unknown; duration: number }>();
  for (const phase of phases) for (const { value, from, duration } of phase.tracks) {
    const origin = origins.get(value);
    if (origin) origin.duration += duration;
    else origins.set(value, { from, duration });
  }
  const moves = [...origins].filter(([value, { from }]) => value.get() !== from);
  await Promise.all(moves.map(([value, { from, duration }]) => new Promise<void>(resolve => {
    const finish = () => { signal.removeEventListener('abort', abort); resolve(); };
    let clock: ReturnType<typeof animate> | undefined;
    const abort = () => { clock?.stop(); finish(); };
    clock = animate(value.get() as any, from as any, { type: 'tween', duration, ease: 'easeInOut', onUpdate: (latest: unknown) => value.set(latest), onComplete: finish });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  })));
}

export function disposePhases(phases: TimelinePhase[]) {
  phases.forEach(phase => phase.tracks.forEach(track => track.animation.stop()));
}
