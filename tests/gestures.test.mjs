import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installGestures } from '../src/ui/gestures.js';

class EventTargetStub {
  listeners = new Map();
  classList = { contains: () => false };

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  dispatch(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

class TimerStub {
  nextId = 0;
  tasks = new Map();

  set = (callback, delay) => {
    const id = ++this.nextId;
    this.tasks.set(id, { callback, delay });
    return id;
  };

  clear = (id) => this.tasks.delete(id);

  run(id) {
    const task = this.tasks.get(id);
    if (!task) return;
    this.tasks.delete(id);
    task.callback();
  }
}

function setup(voiceQuestions) {
  const liveScreen = new EventTargetStub();
  const keyboardTarget = new EventTargetStub();
  const timers = new TimerStub();
  const calls = [];
  installGestures({
    liveScreen,
    keyboardTarget,
    voiceQuestions,
    onAsk: () => calls.push('ask'),
    onPause: () => calls.push('pause'),
    onDescribe: () => calls.push('describe'),
    onToggleOnline: () => calls.push('online'),
    setTimer: timers.set,
    clearTimer: timers.clear,
  });
  return { liveScreen, keyboardTarget, timers, calls };
}

test('voice-question gestures: hold asks, double tap pauses, single tap describes', () => {
  const { liveScreen, keyboardTarget, timers, calls } = setup(true);
  let prevented = false;
  keyboardTarget.dispatch('keydown', { key: 'q', repeat: false });
  keyboardTarget.dispatch('keydown', { key: ' ', repeat: false, preventDefault: () => { prevented = true; } });
  assert.deepEqual(calls, ['ask', 'describe']);
  assert.equal(prevented, true);

  liveScreen.dispatch('pointerdown', { pointerId: 1 });
  timers.run(1);
  liveScreen.dispatch('pointerup', { pointerId: 1 });
  assert.equal(calls.at(-1), 'ask');

  liveScreen.dispatch('pointerdown', { pointerId: 2 });
  liveScreen.dispatch('pointerup', { pointerId: 2 });
  const firstTapTimer = [...timers.tasks.keys()][0];
  liveScreen.dispatch('pointerdown', { pointerId: 3 });
  liveScreen.dispatch('pointerup', { pointerId: 3 });
  assert.equal(calls.at(-1), 'pause');
  assert.equal(timers.tasks.has(firstTapTimer), false);

  liveScreen.dispatch('pointerdown', { pointerId: 4 });
  liveScreen.dispatch('pointerup', { pointerId: 4 });
  const singleTapTimer = [...timers.tasks.keys()][0];
  timers.run(singleTapTimer);
  assert.equal(calls.at(-1), 'describe');
});

test('without voice questions: tap describes, hold pauses, two fingers toggle online', () => {
  const { liveScreen, keyboardTarget, timers, calls } = setup(false);
  keyboardTarget.dispatch('keydown', { key: 'q', repeat: false });
  assert.deepEqual(calls, []);

  liveScreen.dispatch('pointerdown', { pointerId: 1 });
  liveScreen.dispatch('pointerup', { pointerId: 1 });
  assert.equal(calls.at(-1), 'describe');

  liveScreen.dispatch('pointerdown', { pointerId: 2 });
  timers.run([...timers.tasks.keys()][0]);
  liveScreen.dispatch('pointerup', { pointerId: 2 });
  assert.equal(calls.at(-1), 'pause');

  liveScreen.dispatch('pointerdown', { pointerId: 3 });
  liveScreen.dispatch('pointerdown', { pointerId: 4 });
  liveScreen.dispatch('pointerup', { pointerId: 3 });
  liveScreen.dispatch('pointerup', { pointerId: 4 });
  assert.equal(calls.at(-1), 'online');
});
