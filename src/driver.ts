'use client';
import * as React from 'react';
import type { LegacyAnimationControls } from 'motion/react';
import { captureControls, createPhase, disposePhases, endsAtRest, playPhase, seekPhase, rewindPhases, type TimelinePhase } from './reversible-timeline';
import type { IconDriver, IconSvgProps } from './types';

export function useControlsDriver(register: IconSvgProps['register'], ...controls: LegacyAnimationControls[]) {
  useSequenceDriver(register, ['animate'], 'normal', ...controls);
}

// Play upstream's named phases in order, waiting for Motion's actual completion callbacks.
export function useSequenceDriver(register: IconSvgProps['register'], phases: (string | string[] | number)[], resting: string | string[], ...controls: LegacyAnimationControls[]) {
  controls.forEach(captureControls);
  const current = React.useRef(controls);
  current.current = controls;
  const currentPhases = React.useRef(phases);
  currentPhases.current = phases;
  const currentResting = React.useRef(resting);
  currentResting.current = resting;
  const play = React.useRef<Promise<void> | null>(null);
  const playback = React.useRef<AbortController | null>(null);
  // Kept after an abort so rewind() knows where every value started.
  const timelineRef = React.useRef<TimelinePhase[]>([]);
  React.useLayoutEffect(() => {
    const discard = () => { disposePhases(timelineRef.current); timelineRef.current = []; };
    const rest = () => current.current.forEach((control, index) => { control.stop(); const resting = currentResting.current; control.set(Array.isArray(resting) ? resting[index]! : resting); });
    const build = (name: string | string[] | number): TimelinePhase => typeof name === 'number' ? { tracks: [], duration: name } : createPhase(current.current, Array.isArray(name) ? name : [name]);
    // A hover cycle goes there and back. The entrance moves one way only and finishes on the resting drawing.
    const run = async (signal: AbortSignal, entrance: boolean) => {
        if (signal.aborted) return;
        playback.current?.abort();
        const parentSignal = signal;
        const token = new AbortController();
        playback.current = token;
        const cancel = () => token.abort();
        parentSignal.addEventListener('abort', cancel, { once: true });
        signal = token.signal;
        const completed = (async () => {
          discard();
          const timeline = timelineRef.current;
          let forward = true;
          let backward = !entrance;
          if (entrance) {
            const preview = currentPhases.current.map(build);
            // Poses that end elsewhere (a nudged arrow) enter from that pose instead.
            if (!endsAtRest(preview)) { forward = false; backward = true; }
            disposePhases(preview);
          }
          try {
            for (const name of currentPhases.current) {
              if (signal.aborted) break;
              const phase = build(name);
              timeline.push(phase);
              if (forward) await playPhase(phase, false, signal);
              else {
                seekPhase(phase, phase.duration);
                // The next phase reads the values this seek writes on the following frame.
                await new Promise(resolve => requestAnimationFrame(resolve));
              }
            }
            for (const phase of backward ? [...timeline].reverse() : []) {
              if (signal.aborted) break;
              await playPhase(phase, true, signal);
            }
          } finally { if (!signal.aborted && timelineRef.current === timeline) discard(); }
        })();
        play.current = completed;
        let onAbort: (() => void) | undefined;
        try {
          await Promise.race([completed, new Promise<void>(resolve => {
            onAbort = () => { current.current.forEach(control => control.stop()); resolve(); };
            signal.addEventListener('abort', onAbort, { once: true });
          })]);
        } finally { parentSignal.removeEventListener('abort', cancel); if (playback.current === token) playback.current = null; if (onAbort) signal.removeEventListener('abort', onAbort); if (play.current === completed) play.current = null; }
    };
    const driver: IconDriver = {
      play: signal => run(signal, false),
      enter: signal => run(signal, true),
      reset() { playback.current?.abort(); discard(); rest(); },
      async rewind(signal) {
        playback.current?.abort();
        const timeline = timelineRef.current;
        current.current.forEach(control => control.stop());
        await rewindPhases(timeline, signal);
        // A newer play() or reset() owns the elements now.
        if (signal.aborted || timelineRef.current !== timeline) return;
        discard();
        rest();
      },
    };
    register(driver);
    return () => { playback.current?.abort(); discard(); current.current.forEach(control => control.stop()); register(null); };
  }, [register]);
}
