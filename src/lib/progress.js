import { mondayOf, toDateKey } from './volume.js';
import { addDays } from './cardio.js';
import { PLAN, PLAN_WEEKS } from '../data/cardioPlan.js';

// Progress tab engine: plan-week sequencing, plan matching, weekly summaries
// and flat-metric flags for the 12-week treadmill plan. Pure — state slices
// plus a reference date in, plain data out. No DOM.
//
// Plan weeks move on by completion, like the lift rotation, not by the
// calendar: finish a week (all planned sessions, or all but one) and the next
// Monday starts the next plan week; fall short and the week repeats. Two
// empty weeks in a row step back one plan week to ease in.
//
// A flag means "change one thing", never "start a new plan". Every rule stays
// quiet until it has enough data.

export { PLAN_WEEKS };

// A week moves on with at most this many planned sessions missed.
export const ADVANCE_SLACK = 1;

const keyOf = (date) => (typeof date === 'string' ? date.slice(0, 10) : toDateKey(date));

// Whole days from YYYY-MM-DD `a` to `b` (UTC math, so DST can't shift it).
function daysBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function plannedFor(planWeek) {
  return PLAN.find((w) => w.week === planWeek) || null;
}

// Map of Monday week key → { planWeek, reason } from the baseline week (the
// week before planStartWeek) through the week containing `today`. Weeks
// before the baseline are absent (no plan). reason.kind is 'baseline',
// 'start', 'advance', 'repeat', 'back' or 'complete'.
export function planSchedule(progress, today = new Date()) {
  const start = progress.planStartWeek;
  const current = mondayOf(keyOf(today));
  const out = new Map();
  const baseline = addDays(start, -7);
  if (baseline <= current) out.set(baseline, { planWeek: 0, reason: { kind: 'baseline' } });

  let planWeek = 1;
  let reason = { kind: 'start' };
  let emptyRun = 0;
  for (let week = start; week <= current; week = addDays(week, 7)) {
    out.set(week, { planWeek, reason });
    if (week === current || planWeek > PLAN_WEEKS) continue;

    const logged = sessionsInWeek(progress.sessions, week);
    const required = matchPlan(plannedFor(planWeek).sessions, logged).filter((p) => !p.optional);
    const done = required.filter((p) => p.done).length;
    const planned = required.length;
    const from = planWeek;
    emptyRun = logged.length === 0 ? emptyRun + 1 : 0;

    if (done >= planned - ADVANCE_SLACK) {
      planWeek += 1;
      reason = { kind: planWeek > PLAN_WEEKS ? 'complete' : 'advance', from, done, planned };
    } else if (emptyRun >= 2 && planWeek > 1) {
      planWeek -= 1;
      emptyRun = 0;
      reason = { kind: 'back', from };
    } else {
      reason = { kind: 'repeat', from, done, planned };
    }
  }
  return out;
}

// One line on why this week is the plan week it is.
export function scheduleNote(reason) {
  if (!reason) return null;
  switch (reason.kind) {
    case 'advance':
      return { action: 'up', text: `↑ On to week ${reason.from + 1}. You finished week ${reason.from} (${reason.done}/${reason.planned}).` };
    case 'repeat':
      return {
        action: 'hold',
        text: `→ Repeating week ${reason.from}. Last week was ${reason.done}/${reason.planned}; a week moves on at ${reason.planned - ADVANCE_SLACK}/${reason.planned} or better, so the next step never outruns you.`
      };
    case 'back':
      return { action: 'down', text: `↓ Back to week ${reason.from - 1}. Two weeks with nothing logged — one week back to ease in.` };
    case 'complete':
      return { action: 'up', text: `⤒ You finished all ${PLAN_WEEKS} weeks.` };
    default:
      return null;
  }
}

export function sessionsInWeek(sessions, weekStartMonday) {
  return (sessions || [])
    .filter((s) => s.date && mondayOf(s.date) === weekStartMonday)
    .sort((a, b) => a.date.localeCompare(b.date));
}

// Mark each planned slot done when a logged session of the same type exists.
// Logged sessions are consumed earliest first, one slot each, filling required
// slots before optional ones. 'other' and 'legacy' never match.
export function matchPlan(planned, done) {
  const slots = (planned || []).map((p) => ({ ...p, done: false, sessionId: null }));
  const logs = (done || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  for (const s of logs) {
    if (s.type === 'other' || s.type === 'legacy') continue;
    const slot =
      slots.find((p) => !p.done && !p.optional && p.type === s.type) ||
      slots.find((p) => !p.done && p.optional && p.type === s.type);
    if (slot) {
      slot.done = true;
      slot.sessionId = s.id ?? null;
    }
  }
  return slots;
}

function latestInWeek(entries, weekStart) {
  const inWeek = (entries || [])
    .filter((e) => e.date && mondayOf(e.date) === weekStart)
    .sort((a, b) => a.date.localeCompare(b.date));
  return inWeek.length ? inWeek[inWeek.length - 1] : null;
}

const moodDelta = (s) =>
  typeof s.moodBefore === 'number' && typeof s.moodAfter === 'number' ? s.moodAfter - s.moodBefore : null;

export function weekSummary(progress, bodyweight, weekStart, schedule = planSchedule(progress, weekStart)) {
  const sched = schedule.get(weekStart);
  const planWeek = sched ? sched.planWeek : 0;
  const entry = sched ? plannedFor(planWeek) : null;
  const sessions = sessionsInWeek(progress.sessions, weekStart);
  const slots = matchPlan(entry?.sessions, sessions);

  const deltas = sessions.map(moodDelta).filter((d) => d !== null);
  const tests = sessions.filter((s) => s.type === 'test' && s.mileTimeSec > 0).map((s) => s.mileTimeSec);
  const rpes = sessions.filter((s) => typeof s.rpe === 'number').map((s) => s.rpe);

  return {
    week: weekStart,
    planWeek,
    phase: entry?.phase ?? (planWeek > PLAN_WEEKS ? 'Plan complete' : null),
    done: slots.filter((p) => p.done && !p.optional).length,
    optionalDone: slots.filter((p) => p.done && p.optional).length,
    planned: slots.filter((p) => !p.optional).length,
    count: sessions.length,
    minutes: sessions.reduce((a, s) => a + (s.minutes || 0), 0),
    avgRpe: avg(rpes),
    avgMoodDelta: avg(deltas),
    moodRated: deltas.length,
    waist: latestInWeek(progress.waist, weekStart)?.inches ?? null,
    bodyweightLb: latestInWeek(bodyweight, weekStart)?.lb ?? null,
    mileTimeSec: tests.length ? Math.min(...tests) : null
  };
}

// One summary per week from the earliest logged session's week through the
// current week, newest first.
export function allWeeks(progress, bodyweight, today = new Date()) {
  const current = mondayOf(keyOf(today));
  const dates = (progress.sessions || []).map((s) => s.date).filter(Boolean).sort();
  let week = dates.length ? mondayOf(dates[0]) : current;
  if (week > current) week = current;
  const out = [];
  const schedule = planSchedule(progress, current);
  while (week <= current) {
    out.push(weekSummary(progress, bodyweight, week, schedule));
    week = addDays(week, 7);
  }
  return out.reverse();
}

const KEEP = 'Keep the plan.';

// ACSM walking oxygen cost, ml/kg/min: 0.1·v + 1.8·v·grade + 3.5 (v in m/min).
export function walkCost(s) {
  const v = s.speedMph * 26.82;
  return 0.1 * v + 1.8 * v * ((s.inclinePct || 0) / 100) + 3.5;
}

const avgSetting = (list) =>
  `${avg(list.map((s) => s.speedMph)).toFixed(1)} mph @ ${(Math.round(avg(list.map((s) => s.inclinePct || 0)) * 2) / 2)}%`;

export function flatFlags(progress, bodyweight, today = new Date()) {
  const flags = [];
  const todayKey = keyOf(today);
  const thisWeek = mondayOf(todayKey);
  const wk = (n) => addDays(thisWeek, -7 * n); // n weeks back
  const schedule = planSchedule(progress, todayKey);

  // Waist: latest reading vs the earliest reading 21–35 days before it.
  const waist = (progress.waist || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  if (waist.length >= 2) {
    const latest = waist[waist.length - 1];
    const base = waist.find((w) => {
      const d = daysBetween(w.date, latest.date);
      return d >= 21 && d <= 35;
    });
    if (base && !(latest.inches <= base.inches - 0.25)) {
      const weeks = Math.round(daysBetween(base.date, latest.date) / 7);
      flags.push({
        metric: 'waist',
        message: `Waist hasn't dropped in ${weeks} weeks (${base.inches} → ${latest.inches} in). Change one thing: tighten food intake, or add the optional 4th session. ${KEEP}`
      });
    }
  }

  // Easy workload: easy sessions at RPE ≤ 5 with a speed. The easy ladder
  // raises speed or incline, so compare walking cost (ACSM walking equation,
  // ml/kg/min) rather than speed alone. This week + last week vs the two weeks
  // before that.
  const easyIn = (weeks) =>
    (progress.sessions || []).filter(
      (s) => s.type === 'easy' && s.rpe <= 5 && s.speedMph > 0 && weeks.includes(mondayOf(s.date))
    );
  const recent = easyIn([wk(0), wk(1)]);
  const prior = easyIn([wk(3), wk(2)]);
  if (recent.length >= 2 && prior.length >= 2) {
    if (!(avg(recent.map(walkCost)) > avg(prior.map(walkCost)))) {
      flags.push({
        metric: 'easyPace',
        message: `Easy days haven't got harder in 4 weeks (${avgSetting(prior)} → ${avgSetting(recent)}). They only step up when they come in at RPE 4, or 5 twice running, so they're running hot. Change one thing: keep easy days off the day after a hard session, or get an extra hour of sleep the night before. ${KEEP}`
      });
    }
  }

  // Mile test: latest vs the one before it.
  const tests = (progress.sessions || [])
    .filter((s) => s.type === 'test' && s.mileTimeSec > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (tests.length >= 2) {
    const last = tests[tests.length - 1];
    const prev = tests[tests.length - 2];
    if (!(last.mileTimeSec < prev.mileTimeSec)) {
      flags.push({
        metric: 'mileTest',
        message: `Mile time didn't improve since the ${prev.date} test (${formatMileTime(prev.mileTimeSec)} → ${formatMileTime(last.mileTimeSec)}). Change one thing: make the hard intervals truly RPE 8, or keep the day before the test easy. ${KEEP}`
      });
    }
  }

  // Mood: last 3 completed weeks.
  const moodWeeks = [wk(1), wk(2), wk(3)].map((w) => weekSummary(progress, bodyweight, w, schedule));
  const rated = moodWeeks.reduce((a, w) => a + w.moodRated, 0);
  const weekly = moodWeeks.filter((w) => w.avgMoodDelta !== null).map((w) => w.avgMoodDelta);
  if (rated >= 4 && avg(weekly) <= 0) {
    flags.push({
      metric: 'mood',
      message: `Mood after sessions hasn't beaten mood before over the last 3 weeks. Change one thing: keep easy days at RPE 4–5, or move sessions to a better time of day. ${KEEP}`
    });
  }

  // Adherence: the last 2 completed weeks each short by 2+ planned sessions.
  const adh = [wk(1), wk(2)].map((w) => weekSummary(progress, bodyweight, w, schedule));
  if (adh.every((w) => w.planned > 0 && w.done < w.planned - 1)) {
    flags.push({
      metric: 'adherence',
      message: `Two weeks in a row with 2+ planned sessions not done (${adh[1].done}/${adh[1].planned}, ${adh[0].done}/${adh[0].planned}). Change one thing: set fixed session days, or cut sessions to 20 minutes rather than skipping. ${KEEP}`
    });
  }

  return flags;
}

const MILE_RE = /^(\d{1,2}):([0-5]\d)$/;

// 'm:ss' or 'mm:ss' → seconds, else null.
export function parseMileTime(str) {
  const m = MILE_RE.exec(String(str ?? '').trim());
  if (!m) return null;
  const sec = Number(m[1]) * 60 + Number(m[2]);
  return sec > 0 ? sec : null;
}

export function formatMileTime(sec) {
  if (!(sec > 0)) return '';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

