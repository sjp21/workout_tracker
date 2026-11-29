import { describe, it, expect } from 'vitest';
import { prescribe, easyUp, easyDown, historyOf, lastLine, fmtDur } from './cardioRx.js';
import { plannedFor } from './progress.js';

let n = 0;
const s = (date, type, extra = {}) => ({ id: `r${n++}`, date, type, minutes: 30, rpe: 5, ...extra });
const slot = (week, i) => plannedFor(week).sessions[i];
const TODAY = '2026-12-10';

const easyLog = (date, speedMph, inclinePct, rpe, extra = {}) =>
  s(date, 'easy', { speedMph, inclinePct, rpe, rx: { minutes: 30 }, ...extra });
const rwLog = (date, speedMph, rpe, done = 6, extra = {}) =>
  s(date, 'runwalk', { speedMph, inclinePct: 1, rpe, intervalsPlanned: 6, intervalsDone: done, rx: { workSec: 120 }, ...extra });

describe('easy ladder', () => {
  it('adds 0.1 mph up to 3.5, then 1% incline up to 12, then speed to 4.0', () => {
    expect(easyUp({ speedMph: 3.3, inclinePct: 8 })).toEqual({ speedMph: 3.4, inclinePct: 8 });
    expect(easyUp({ speedMph: 3.5, inclinePct: 8 })).toEqual({ speedMph: 3.5, inclinePct: 9 });
    expect(easyUp({ speedMph: 3.5, inclinePct: 12 })).toEqual({ speedMph: 3.6, inclinePct: 12 });
    expect(easyUp({ speedMph: 4.0, inclinePct: 12 })).toBeNull();
  });

  it('steps down by 1% incline, or 0.2 mph when flat', () => {
    expect(easyDown({ speedMph: 3.5, inclinePct: 9 })).toEqual({ speedMph: 3.5, inclinePct: 8 });
    expect(easyDown({ speedMph: 3.5, inclinePct: 0 })).toEqual({ speedMph: 3.3, inclinePct: 0 });
  });
});

describe('prescribe · easy', () => {
  const sl = { type: 'easy', minutes: 30 };

  it('starts at the default with no history', () => {
    const rx = prescribe(sl, [], TODAY);
    expect(rx).toMatchObject({ speedMph: 3.3, inclinePct: 8, action: 'first' });
    expect(rx.summary).toBe('30 min · 3.3 mph @ 8%');
  });

  it('steps up after RPE 4', () => {
    const rx = prescribe(sl, [easyLog('2026-12-08', 3.3, 8, 4)], TODAY);
    expect(rx).toMatchObject({ speedMph: 3.4, inclinePct: 8, action: 'up' });
    expect(rx.message).toMatch(/^↑ 3\.4 mph @ 8% \(\+0\.1 mph\)/);
  });

  it('holds after one RPE 5, steps up after two at the same setting', () => {
    expect(prescribe(sl, [easyLog('2026-12-08', 3.3, 8, 5)], TODAY).action).toBe('hold');
    const two = [easyLog('2026-12-06', 3.3, 8, 5), easyLog('2026-12-08', 3.3, 8, 5)];
    expect(prescribe(sl, two, TODAY)).toMatchObject({ speedMph: 3.4, action: 'up' });
  });

  it('does not count RPE 5 at a different setting toward the pair', () => {
    const two = [easyLog('2026-12-06', 3.2, 8, 5), easyLog('2026-12-08', 3.3, 8, 5)];
    expect(prescribe(sl, two, TODAY).action).toBe('hold');
  });

  it('holds two RPE 5s when this session is longer', () => {
    const two = [easyLog('2026-12-06', 3.3, 8, 5), easyLog('2026-12-08', 3.3, 8, 5)];
    const rx = prescribe({ type: 'easy', minutes: 35 }, two, TODAY);
    expect(rx.action).toBe('hold');
    expect(rx.message).toContain('35 min, up from 30');
  });

  it('holds at RPE 6 once, steps down at RPE 6 twice, steps down at RPE 7+ or pain', () => {
    expect(prescribe(sl, [easyLog('2026-12-08', 3.5, 9, 6)], TODAY).action).toBe('hold');
    expect(prescribe(sl, [easyLog('2026-12-06', 3.5, 9, 6), easyLog('2026-12-08', 3.5, 9, 6)], TODAY))
      .toMatchObject({ inclinePct: 8, action: 'down' });
    expect(prescribe(sl, [easyLog('2026-12-08', 3.5, 9, 7)], TODAY)).toMatchObject({ inclinePct: 8, action: 'down' });
    expect(prescribe(sl, [easyLog('2026-12-08', 3.5, 9, 4, { pain: true })], TODAY).action).toBe('down');
  });

  it('holds when the last one was cut short', () => {
    const rx = prescribe(sl, [easyLog('2026-12-08', 3.3, 8, 4, { minutes: 20 })], TODAY);
    expect(rx.action).toBe('hold');
    expect(rx.message).toContain('20 of 30 min');
  });

  it('eases back in after 3+ weeks off', () => {
    const rx = prescribe(sl, [easyLog('2026-11-01', 3.5, 10, 4)], TODAY);
    expect(rx).toMatchObject({ speedMph: 3.5, inclinePct: 9, action: 'restart' });
  });

  it('caps at the top of the walking ladder', () => {
    expect(prescribe(sl, [easyLog('2026-12-08', 4.0, 12, 4)], TODAY).action).toBe('cap');
  });

  it('skips sessions logged without a speed', () => {
    const rx = prescribe(sl, [easyLog('2026-12-06', 3.4, 8, 5), s('2026-12-08', 'easy', { rpe: 3 })], TODAY);
    expect(rx).toMatchObject({ speedMph: 3.4, action: 'hold' });
  });
});

describe('prescribe · intervals', () => {
  const rw = slot(1, 1); // 6 × 2 min jog

  it('run-walk starts at 5.5 mph and lays out warm-up, reps, cool-down', () => {
    const rx = prescribe(rw, [], TODAY);
    expect(rx).toMatchObject({ speedMph: 5.5, inclinePct: 1, action: 'first' });
    expect(rx.steps.map((x) => x.label)).toEqual(['5 min', '6 ×', '5 min']);
    expect(rx.steps[1].text).toBe('2 min jog · 5.5 mph @ 1%');
    expect(rx.steps[1].sub).toBe('then 1 min walk · 3.0 mph');
    expect(rx.summary).toBe('6 × 2 min jog @ 5.5 mph');
  });

  it('+0.1 at target RPE, +0.2 under it', () => {
    expect(prescribe(rw, [rwLog('2026-12-08', 5.5, 6)], TODAY)).toMatchObject({ speedMph: 5.6, action: 'up' });
    expect(prescribe(rw, [rwLog('2026-12-08', 5.5, 5)], TODAY)).toMatchObject({ speedMph: 5.7, action: 'up' });
  });

  it('holds one notch over target or one missed rep; −0.2 for two missed, two notches over, or pain', () => {
    expect(prescribe(rw, [rwLog('2026-12-08', 5.5, 7)], TODAY)).toMatchObject({ speedMph: 5.5, action: 'hold' });
    expect(prescribe(rw, [rwLog('2026-12-08', 5.5, 6, 5)], TODAY)).toMatchObject({ speedMph: 5.5, action: 'hold' });
    expect(prescribe(rw, [rwLog('2026-12-08', 5.5, 6, 4)], TODAY)).toMatchObject({ speedMph: 5.3, action: 'down' });
    expect(prescribe(rw, [rwLog('2026-12-08', 5.5, 8)], TODAY)).toMatchObject({ speedMph: 5.3, action: 'down' });
    const pain = prescribe(rw, [rwLog('2026-12-08', 5.5, 5, 6, { pain: true })], TODAY);
    expect(pain).toMatchObject({ speedMph: 5.3, action: 'down' });
    expect(pain.message).toContain('walk the jog parts');
  });

  it('holds speed when the session is longer than last time', () => {
    const rx = prescribe(slot(2, 1), [rwLog('2026-12-08', 5.5, 6)], TODAY); // 2.5 min jogs vs 2
    expect(rx).toMatchObject({ speedMph: 5.5, action: 'hold' });
    expect(rx.message).toContain('6 × 2.5 min vs 6 × 2 min');
  });

  it('still nudges +0.1 on a longer session if the last one was very easy', () => {
    expect(prescribe(slot(2, 1), [rwLog('2026-12-08', 5.5, 4)], TODAY)).toMatchObject({ speedMph: 5.6, action: 'up' });
  });

  it('seeds the first HIIT from the last run-walk, and 4×4 from HIIT', () => {
    const hiit = prescribe(slot(4, 1), [rwLog('2026-12-08', 5.8, 6)], TODAY);
    expect(hiit).toMatchObject({ speedMph: 7.3, action: 'first' });
    expect(hiit.message).toContain('set from your last Run-walk (5.8 mph)');
    const h = s('2026-12-08', 'hiit', { speedMph: 7.4, inclinePct: 1, intervalsPlanned: 8, intervalsDone: 8, rpe: 8 });
    expect(prescribe(slot(8, 1), [h], TODAY)).toMatchObject({ speedMph: 6.9, action: 'first' });
  });

  it('holds speed in the recovery week', () => {
    const h = s('2026-12-08', 'hiit', { speedMph: 7.4, inclinePct: 1, intervalsPlanned: 8, intervalsDone: 8, rpe: 7, rx: { workSec: 60 } });
    const sl = { ...slot(7, 1), recovery: true };
    expect(prescribe(sl, [h], TODAY)).toMatchObject({ speedMph: 7.4, action: 'hold' });
  });

  it('switches to incline at the run-walk speed cap', () => {
    expect(prescribe(rw, [rwLog('2026-12-08', 7.0, 5)], TODAY)).toMatchObject({ speedMph: 7.0, inclinePct: 2, action: 'cap' });
  });
});

describe('prescribe · test', () => {
  const t = slot(0, 0);

  it('starts at 6.0 @ 3.5% with no test yet', () => {
    const rx = prescribe(t, [], TODAY);
    expect(rx).toMatchObject({ speedMph: 6, inclinePct: 3.5, action: 'first' });
    expect(rx.steps[1].text).toContain('6.0 mph @ 3.5%');
  });

  it('starts the retest at the last mile pace', () => {
    const rx = prescribe(slot(6, 2), [s('2026-11-29', 'test', { mileTimeSec: 600 })], TODAY);
    expect(rx.speedMph).toBe(6);
    expect(rx.message).toContain('Beat 10:00');
  });
});

describe('helpers', () => {
  it('returns null for unplanned types', () => {
    expect(prescribe({ type: 'other' }, [], TODAY)).toBeNull();
  });

  it('orders history by date, then log order', () => {
    const a = s('2026-12-08', 'easy', { speedMph: 3.3 });
    const b = s('2026-12-06', 'easy', { speedMph: 3.2 });
    const c = s('2026-12-08', 'easy', { speedMph: 3.4 });
    expect(historyOf('easy', [a, b, c]).map((x) => x.speedMph)).toEqual([3.2, 3.3, 3.4]);
  });

  it('formats durations and the last line', () => {
    expect(fmtDur(30)).toBe('30 s');
    expect(fmtDur(150)).toBe('2.5 min');
    expect(lastLine(rwLog('2026-12-08', 5.5, 6, 5))).toBe('5.5 mph @ 1% · 5/6 reps · 30 min · RPE 6');
  });
});
