import { mondayOf, toDateKey } from './volume.js';
import { addDays } from './cardio.js';
import { PLAN, PLAN_WEEKS } from '../data/cardioPlan.js';

// Progress tab engine: plan-week math, plan matching, weekly summaries and
// flat-metric flags for the 12-week treadmill plan. Pure — state slices plus a
// reference date in, plain data out. No DOM.
//
// A flag means "change one thing", never "start a new plan". Every rule stays
// quiet until it has enough data.

export { PLAN_WEEKS };

const keyOf = (date) => (typeof date === 'string' ? date.slice(0, 10) : toDateKey(date));

// Whole days from YYYY-MM-DD `a` to `b` (UTC math, so DST can't shift it).
function daysBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// 0 before the plan starts, 1–12 inside it, 13+ after it.
export function planWeekFor(date, planStartWeek) {
  const key = keyOf(date);
  if (key < planStartWeek) return 0;
  return Math.floor(daysBetween(planStartWeek, key) / 7) + 1;
}

export function plannedFor(planWeek) {
  return PLAN.find((w) => w.week === planWeek) || null;
}

// The plan entry that applies to the Mon-anchored week starting `weekStart`.
// Week 0 (baseline) applies only to the week right before the plan starts;
// older pre-plan weeks (e.g. legacy cardio) have no plan.
export function planEntryForWeek(weekStart, planStartWeek) {
  const pw = planWeekFor(weekStart, planStartWeek);
  if (pw === 0 && weekStart !== addDays(planStartWeek, -7)) return null;
  return plannedFor(pw);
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

export function weekSummary(progress, bodyweight, weekStart) {
  const planStart = progress.planStartWeek;
  const planWeek = planWeekFor(weekStart, planStart);
  const entry = planEntryForWeek(weekStart, planStart);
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
  while (week <= current) {
    out.push(weekSummary(progress, bodyweight, week));
    week = addDays(week, 7);
  }
  return out.reverse();
}

const KEEP = 'Keep the plan.';

export function flatFlags(progress, bodyweight, today = new Date()) {
  const flags = [];
  const todayKey = keyOf(today);
  const thisWeek = mondayOf(todayKey);
  const wk = (n) => addDays(thisWeek, -7 * n); // n weeks back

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

  // Easy pace: easy sessions at RPE ≤ 5 with a speed. This week + last week vs
  // the two weeks before that.
  const easyIn = (weeks) =>
    (progress.sessions || []).filter(
      (s) => s.type === 'easy' && s.rpe <= 5 && s.speedMph > 0 && weeks.includes(mondayOf(s.date))
    );
  const recent = easyIn([wk(0), wk(1)]);
  const prior = easyIn([wk(3), wk(2)]);
  if (recent.length >= 2 && prior.length >= 2) {
    const r = avg(recent.map((s) => s.speedMph));
    const p = avg(prior.map((s) => s.speedMph));
    if (!(r > p)) {
      flags.push({
        metric: 'easyPace',
        message: `Easy pace hasn't picked up over the last 4 weeks (${p.toFixed(1)} → ${r.toFixed(1)} mph at RPE ≤ 5). Change one thing: add 0.1–0.2 mph on easy days if RPE stays at 4–5, or add 1% incline. ${KEEP}`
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
  const moodWeeks = [wk(1), wk(2), wk(3)].map((w) => weekSummary(progress, bodyweight, w));
  const rated = moodWeeks.reduce((a, w) => a + w.moodRated, 0);
  const weekly = moodWeeks.filter((w) => w.avgMoodDelta !== null).map((w) => w.avgMoodDelta);
  if (rated >= 4 && avg(weekly) <= 0) {
    flags.push({
      metric: 'mood',
      message: `Mood after sessions hasn't beaten mood before over the last 3 weeks. Change one thing: keep easy days at RPE 4–5, or move sessions to a better time of day. ${KEEP}`
    });
  }

  // Adherence: the last 2 completed weeks each short by 2+ planned sessions.
  const adh = [wk(1), wk(2)].map((w) => weekSummary(progress, bodyweight, w));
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

