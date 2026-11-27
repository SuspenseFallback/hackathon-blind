import { DOUBLE_TAP_MS, LONG_PRESS_MS } from '../constants.js';

export function installGestures({
  liveScreen,
  keyboardTarget = window,
  voiceQuestions,
  onAsk,
  onPause,
  onDescribe,
  onToggleOnline,
  longPressMs = LONG_PRESS_MS,
  doubleTapMs = DOUBLE_TAP_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const gesture = { pointers: new Set(), max: 0, timer: null, longFired: false, tapTimer: null };
  const controlPointers = new Set();
  const isGestureControl = (event) => event.target?.closest?.('[data-gesture-ignore]');

  liveScreen.addEventListener('pointerdown', (e) => {
    if (isGestureControl(e)) {
      controlPointers.add(e.pointerId);
      return;
    }
    gesture.pointers.add(e.pointerId);
    if (gesture.pointers.size === 1) {
      gesture.max = 1;
      gesture.longFired = false;
      gesture.cancelled = false;

      gesture.timer = setTimer(() => {
        if (gesture.max !== 1) return;
        gesture.longFired = true;
        voiceQuestions ? onAsk() : onPause();
      }, longPressMs);
    }

    gesture.max = Math.max(gesture.max, gesture.pointers.size);
    if (gesture.pointers.size > 1) clearTimer(gesture.timer);
  });

  liveScreen.addEventListener('pointerup', (e) => {
    if (controlPointers.delete(e.pointerId) || isGestureControl(e)) return;
    if (!gesture.pointers.delete(e.pointerId) || gesture.pointers.size) return;
    clearTimer(gesture.timer);

    if (gesture.longFired || gesture.cancelled) return;
    if (gesture.max >= 2) return onToggleOnline();
    if (!voiceQuestions) return onDescribe();

    if (gesture.tapTimer) {
      clearTimer(gesture.tapTimer);
      gesture.tapTimer = null;
      onPause();
    } else {
      gesture.tapTimer = setTimer(() => {
        gesture.tapTimer = null;
        onDescribe();
      }, doubleTapMs);
    }
  });

  keyboardTarget.addEventListener('keydown', (e) => {
    if (liveScreen.classList.contains('hidden') || e.repeat) return;
    if (isGestureControl(e)) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onDescribe(); }
    else if ((e.key === 'q' || e.key === 'Q') && voiceQuestions) onAsk();
    else if (e.key === 'p' || e.key === 'P') onPause();
    else if (e.key === 'o' || e.key === 'O') onToggleOnline();
  });

  liveScreen.addEventListener('pointercancel', (e) => {
    if (controlPointers.delete(e.pointerId)) return;
    gesture.pointers.delete(e.pointerId);
    if (gesture.max > 1) clearTimer(gesture.timer);
    gesture.cancelled = true;
  });

  liveScreen.addEventListener('contextmenu', (e) => e.preventDefault());
}
