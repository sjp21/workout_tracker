import { describe, it, expect } from 'vitest';
import {
  plannedFor, planSchedule, scheduleNote, sessionsInWeek, matchPlan, weekSummary,
  allWeeks, flatFlags, parseMileTime, formatMileTime
} from './progress.js';
import { PLAN } from '../data/cardioPlan.js';

const START = '2026-11-30';
let n = 0;
const s = (date, type, extra = {}) => ({ id: `t${n++}`, date, type, minutes: 30, rpe: 5, ...extra });
const prog = (sessions = [], waist = []) => ({ planStartWeek: START, sessions, waist });

describe('plan data', () => {
  it('has weeks 0–12 with one test at 0, 6 and 12', () => {
    expect(PLAN.map((w) => w.week)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const testWeeks = PLAN.filter((w) => w.sessions.some((x) => x.type === 'test')).map((w) => w.week);
    expect(testWeeks).toEqual([0, 6, 12]);
  });

  it('marks the week 9–11 short sessions optional', () => {
    for (const w of [9, 10, 11]) {
      const opt = plannedFor(w).sessions.filter((x) => x.optional);
      expect(opt.map((x) => x.type)).toEqual(['short']);
    }
  });
});

// Every required session of plan weeks 1..n, one per weekday from START.
const fullWeeks = (n) => {
  const out = [];
  for (let w = 1; w <= n; w++) {
    const monday = new Date(Date.UTC(2026, 10, 30 + 7 * (w - 1)));
    plannedFor(w).sessions.filter((x) => !x.optional).forEach((x, i) => {
      const d = new Date(monday);
      d.setUTCDate(d.getUTCDate() + i);
      out.push(s(d.toISOString().slice(0, 10), x.type));
    });
  }
  return out;
};

describe('planSchedule', () => {
  const at = (p, week, today = week) => planSchedule(p, today).get(week);

  it('the week before the start is baseline; week 1 starts on the start date', () => {
    expect(at(prog(), '2026-11-23')).toEqual({ planWeek: 0, reason: { kind: 'baseline' } });
    expect(at(prog(), '2026-11-30').planWeek).toBe(1);
    expect(planSchedule(prog(), '2026-11-29').get('2026-11-16')).toBeUndefined();
  });

  it('advances when a week is finished, or one short', () => {
    const p = prog([s('2026-11-30', 'easy'), s('2026-12-02', 'runwalk')]); // 2/3
    expect(at(p, '2026-12-07')).toEqual({ planWeek: 2, reason: { kind: 'advance', from: 1, done: 2, planned: 3 } });
  });

  it('repeats a week that was 2+ short', () => {
    const p = prog([s('2026-11-30', 'easy')]);
    expect(at(p, '2026-12-07')).toEqual({ planWeek: 1, reason: { kind: 'repeat', from: 1, done: 1, planned: 3 } });
  });

  it('follows completion, not the calendar', () => {
    const p = prog([...fullWeeks(2), s('2026-12-21', 'easy')]); // week 3 done only partly, in the 4th calendar week
    expect(at(p, '2026-12-14').planWeek).toBe(3);
    expect(at(p, '2026-12-21').planWeek).toBe(3);
    expect(at(p, '2026-12-28').planWeek).toBe(3);
  });

  it('steps back one week after two empty weeks in a row', () => {
    const p = prog(fullWeeks(3)); // nothing logged weeks of 12-21 and 12-28
    expect(at(p, '2026-12-21').planWeek).toBe(4);
    expect(at(p, '2026-12-28').planWeek).toBe(4);
    expect(at(p, '2027-01-04')).toEqual({ planWeek: 3, reason: { kind: 'back', from: 4 } });
  });

  it('never steps back below week 1', () => {
    expect(at(prog(), '2027-01-04', '2027-01-04').planWeek).toBe(1);
  });

  it('marks the plan complete after week 12', () => {
    const p = prog(fullWeeks(12));
    const sched = planSchedule(p, '2027-02-22');
    expect(sched.get('2027-02-22')).toMatchObject({ planWeek: 13, reason: { kind: 'complete' } });
  });

  it('explains the week in one line', () => {
    expect(scheduleNote({ kind: 'advance', from: 2, done: 3, planned: 3 }).text).toMatch(/^↑ On to week 3/);
    expect(scheduleNote({ kind: 'repeat', from: 2, done: 1, planned: 3 }).text).toContain('moves on at 2/3');
    expect(scheduleNote({ kind: 'start' })).toBeNull();
  });
});

describe('sessionsInWeek', () => {
  it('filters by Monday week and sorts by date', () => {
    const out = sessionsInWeek([s('2026-12-03', 'easy'), s('2026-11-29', 'test'), s('2026-11-30', 'easy')], '2026-11-30');
    expect(out.map((x) => x.date)).toEqual(['2026-11-30', '2026-12-03']);
  });
});

describe('matchPlan', () => {
  const wk1 = plannedFor(1).sessions;

  it('two easy logs + one runwalk fill all three week-1 slots', () => {
    const out = matchPlan(wk1, [s('2026-11-30', 'easy'), s('2026-12-02', 'runwalk'), s('2026-12-04', 'easy')]);
    expect(out.every((p) => p.done)).toBe(true);
  });

  it('one easy log cannot fill two easy slots', () => {
    const out = matchPlan(wk1, [s('2026-11-30', 'easy')]);
    expect(out.map((p) => p.done)).toEqual([true, false, false]);
  });

  it('other and legacy match nothing', () => {
    const out = matchPlan(wk1, [s('2026-11-30', 'other'), s('2026-12-01', 'legacy')]);
    expect(out.some((p) => p.done)).toBe(false);
  });

  it('handles a null plan', () => {
    expect(matchPlan(null, [s('2026-11-30', 'easy')])).toEqual([]);
  });
});

describe('weekSummary', () => {
  it('averages mood delta only over sessions with both moods', () => {
    const p = prog([
      s('2026-11-30', 'easy', { moodBefore: 4, moodAfter: 7 }),
      s('2026-12-01', 'runwalk', { moodBefore: 5, moodAfter: 6 }),
      s('2026-12-02', 'easy', { moodAfter: 9 })
    ]);
    const w = weekSummary(p, [], '2026-11-30');
    expect(w.avgMoodDelta).toBe(2);
    expect(w.moodRated).toBe(2);
    expect(w.planWeek).toBe(1);
    expect(w.phase).toBe('Base');
    expect(w.done).toBe(3);
    expect(w.planned).toBe(3);
    expect(w.minutes).toBe(90);
  });

  it('picks the latest waist and bodyweight reading in the week', () => {
    const p = prog([], [{ date: '2026-12-01', inches: 35 }, { date: '2026-12-05', inches: 34.5 }, { date: '2026-12-08', inches: 34 }]);
    const bw = [{ date: '2026-11-30', lb: 190 }, { date: '2026-12-03', lb: 189 }];
    const w = weekSummary(p, bw, '2026-11-30');
    expect(w.waist).toBe(34.5);
    expect(w.bodyweightLb).toBe(189);
  });

  it('takes the best mile test of the week and counts legacy minutes only', () => {
    const p = prog([
      s('2026-11-29', 'test', { mileTimeSec: 560 }),
      s('2026-11-28', 'test', { mileTimeSec: 540 }),
      s('2026-11-25', 'legacy', { minutes: 40 })
    ]);
    const w = weekSummary(p, [], '2026-11-23');
    expect(w.mileTimeSec).toBe(540);
    expect(w.minutes).toBe(100);
    expect(w.done).toBe(1);
    expect(w.planned).toBe(1);
  });

  it('counts an optional session separately from planned', () => {
    const p = prog([...fullWeeks(8), s('2027-01-26', 'short')]);
    const w = weekSummary(p, [], '2027-01-25'); // plan week 9
    expect(w.planWeek).toBe(9);
    expect(w.planned).toBe(3);
    expect(w.done).toBe(0);
    expect(w.optionalDone).toBe(1);
  });

  it('nulls with no data', () => {
    const w = weekSummary(prog(), [], '2026-11-30');
    expect(w).toMatchObject({ avgRpe: null, avgMoodDelta: null, waist: null, bodyweightLb: null, mileTimeSec: null, minutes: 0 });
  });
});

describe('allWeeks', () => {
  it('runs from the earliest session week to today, newest first', () => {
    const p = prog([s('2026-11-18', 'legacy'), s('2026-12-01', 'easy')]);
    const weeks = allWeeks(p, [], '2026-12-02').map((w) => w.week);
    expect(weeks).toEqual(['2026-11-30', '2026-11-23', '2026-11-16']);
  });

  it('shows just the current week with no sessions', () => {
    expect(allWeeks(prog(), [], '2026-11-29').map((w) => w.week)).toEqual(['2026-11-23']);
  });
});

describe('flatFlags', () => {
  const metrics = (p, today, bw = []) => flatFlags(p, bw, today).map((f) => f.metric);

  it('is quiet with no data', () => {
    expect(flatFlags(prog(), [], '2026-12-02')).toEqual([]);
  });

  describe('waist', () => {
    it('flags when the latest reading is < 0.25 in below the reading 21–35 days earlier', () => {
      const p = prog([], [{ date: '2026-11-29', inches: 35 }, { date: '2026-12-13', inches: 34.9 }, { date: '2026-12-27', inches: 34.8 }]);
      const flags = flatFlags(p, [], '2026-12-27').filter((f) => f.metric === 'waist');
      expect(flags).toHaveLength(1);
      expect(flags[0].message).toMatch(/^Waist hasn't dropped in 4 weeks/);
      expect(flags[0].message).toMatch(/Keep the plan\.$/);
    });

    it('stays quiet when waist dropped 0.25 in or more', () => {
      const p = prog([], [{ date: '2026-11-29', inches: 35 }, { date: '2026-12-27', inches: 34.75 }]);
      expect(metrics(p, '2026-12-27')).not.toContain('waist');
    });

    it('stays quiet when readings span under 21 days', () => {
      const p = prog([], [{ date: '2026-12-13', inches: 35 }, { date: '2026-12-27', inches: 35 }]);
      expect(metrics(p, '2026-12-27')).not.toContain('waist');
    });
  });

  describe('easy pace', () => {
    const easy = (date, mph) => s(date, 'easy', { speedMph: mph, rpe: 4 });

    it('flags when the last 2 weeks are not faster than the 2 before', () => {
      const p = prog([
        easy('2026-11-30', 3.3), easy('2026-12-03', 3.3), // wk -3, -2 (today in wk of 12-21)
        easy('2026-12-07', 3.3), easy('2026-12-10', 3.3),
        easy('2026-12-14', 3.3), easy('2026-12-21', 3.3)
      ]);
      expect(metrics(p, '2026-12-22')).toContain('easyPace');
    });

    it('stays quiet when faster', () => {
      const p = prog([easy('2026-11-30', 3.3), easy('2026-12-07', 3.3), easy('2026-12-14', 3.5), easy('2026-12-21', 3.5)]);
      expect(metrics(p, '2026-12-22')).not.toContain('easyPace');
    });

    it('stays quiet with < 2 sessions in a window, or RPE above 5', () => {
      const p = prog([
        easy('2026-11-30', 3.3), s('2026-12-07', 'easy', { speedMph: 3.3, rpe: 7 }),
        easy('2026-12-14', 3.3), easy('2026-12-21', 3.3)
      ]);
      expect(metrics(p, '2026-12-22')).not.toContain('easyPace');
    });
  });

  describe('mile test', () => {
    it('flags when the latest test is not faster', () => {
      const p = prog([s('2026-11-29', 'test', { mileTimeSec: 522 }), s('2027-01-10', 'test', { mileTimeSec: 525 })]);
      const flags = flatFlags(p, [], '2027-01-10');
      expect(flags.map((f) => f.metric)).toContain('mileTest');
      expect(flags.find((f) => f.metric === 'mileTest').message).toContain('8:42 → 8:45');
    });

    it('stays quiet when faster, or with one test', () => {
      expect(metrics(prog([s('2026-11-29', 'test', { mileTimeSec: 522 }), s('2027-01-10', 'test', { mileTimeSec: 500 })]), '2027-01-10')).not.toContain('mileTest');
      expect(metrics(prog([s('2026-11-29', 'test', { mileTimeSec: 522 })]), '2027-01-10')).not.toContain('mileTest');
    });
  });

  describe('mood', () => {
    const m = (date, b, a) => s(date, 'other', { moodBefore: b, moodAfter: a });

    it('flags when mood delta averages ≤ 0 over the last 3 completed weeks', () => {
      const p = prog([m('2026-11-30', 6, 6), m('2026-12-07', 6, 5), m('2026-12-09', 6, 6), m('2026-12-14', 6, 6)]);
      expect(metrics(p, '2026-12-22')).toContain('mood');
    });

    it('stays quiet with fewer than 4 rated sessions, or a positive delta', () => {
      expect(metrics(prog([m('2026-11-30', 6, 5), m('2026-12-07', 6, 5), m('2026-12-14', 6, 5)]), '2026-12-22')).not.toContain('mood');
      expect(metrics(prog([m('2026-11-30', 5, 7), m('2026-12-07', 5, 7), m('2026-12-09', 6, 6), m('2026-12-14', 5, 6)]), '2026-12-22')).not.toContain('mood');
    });

    it('ignores the current (incomplete) week', () => {
      const p = prog([m('2026-12-21', 6, 4), m('2026-12-21', 6, 4), m('2026-12-22', 6, 4), m('2026-12-22', 6, 4)]);
      expect(metrics(p, '2026-12-22')).not.toContain('mood');
    });
  });

  describe('adherence', () => {
    it('flags when 2 completed weeks in a row are 2+ sessions short', () => {
      const p = prog([s('2026-12-07', 'easy'), s('2026-12-14', 'easy')]); // weeks 2 and 3: 1/3 each
      expect(metrics(p, '2026-12-22')).toContain('adherence');
    });

    it('stays quiet when one of the weeks is only 1 short', () => {
      const p = prog([s('2026-12-07', 'easy'), s('2026-12-08', 'runwalk'), s('2026-12-14', 'easy')]);
      expect(metrics(p, '2026-12-22')).not.toContain('adherence');
    });

    it('stays quiet before the plan has 2 completed weeks', () => {
      expect(metrics(prog(), '2026-12-02')).not.toContain('adherence');
    });
  });
});

describe('mile time parsing', () => {
  it('round-trips', () => {
    expect(parseMileTime('8:42')).toBe(522);
    expect(formatMileTime(522)).toBe('8:42');
    expect(parseMileTime('10:05')).toBe(605);
    expect(formatMileTime(parseMileTime('7:09'))).toBe('7:09');
  });

  it('rejects bad input', () => {
    for (const bad of ['8:75', 'abc', '', '8', '8:5', '842', '123:00', null, undefined, '0:00']) {
      expect(parseMileTime(bad)).toBeNull();
    }
  });

  it('formats nothing as blank', () => {
    expect(formatMileTime(null)).toBe('');
  });
});
