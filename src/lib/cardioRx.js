import { INTERVAL_TYPES, TARGET_RPE, typeLabel } from '../data/cardioPlan.js';
import { toDateKey } from './volume.js';
import { formatMileTime } from './progress.js';

// Cardio prescription engine — the treadmill version of progression.js.
// The plan (src/data/cardioPlan.js) fixes each session's structure; this sets
// its speed and incline from the last session of the same type, the way
// suggestNext sets dumbbell weight. Speed/incline is the load, session RPE is
// the effort check (RIR's job on the lift side), and reps done is the
// completion check. Pure: slot + session log + date in, prescription out.
//
// Easy (incline walk, target RPE 4–5): a ladder of small steps — +0.1 mph up
// to 3.5, then +1% incline up to 12%, then +0.1 mph up to 4.0.
//   RPE ≤ 4 → step up. RPE 5 twice in a row at the same setting → step up.
//   RPE 6 → hold (twice → step down). RPE ≥ 7 or pain → step down.
// Intervals (run-walk target RPE 6, hard bouts 8), speed in 0.1 mph steps:
//   all reps, RPE below target → +0.2. All reps at target → +0.1.
//   One rep missed or one notch over → hold. Two+ missed, two+ notches over
//   or pain → −0.2. A longer session than last time (more reps or longer
//   bouts) holds speed — the extra work is the progression that week — and a
//   recovery week always holds.
// Any type: last one more than STALE_DAYS ago → one step back to ease in.

export const STALE_DAYS = 21;

export const WALK = { speedMph: 3.0, inclinePct: 1 }; // warm-up, recoveries, cool-down

export const DEFAULTS = {
  easy: { speedMph: 3.3, inclinePct: 8 },
  runwalk: { speedMph: 5.5, inclinePct: 1 },
  hiit: { speedMph: 7.0, inclinePct: 1 },
  fourByFour: { speedMph: 6.5, inclinePct: 1 },
  short: { speedMph: 7.5, inclinePct: 1 },
  test: { speedMph: 6.0, inclinePct: 3.5 }
};

// A type with no history starts from a related type's last speed + offset.
const SEEDS = {
  hiit: { from: 'runwalk', offset: 1.5 },
  fourByFour: { from: 'hiit', offset: -0.5 },
  short: { from: 'hiit', offset: 0.5 }
};

const EASY_FAST_WALK = 3.5;
const EASY_MAX_INCLINE = 12;
const EASY_MAX_SPEED = 4.0;
const MAX_SPEED = { runwalk: 7.0, hiit: 10, fourByFour: 10, short: 11 };
const MIN_SPEED = 2.5;
const MAX_INTERVAL_INCLINE = 6;

const WORK_WORD = { runwalk: 'jog', hiit: 'hard', fourByFour: 'hard', short: 'fast' };

const r1 = (x) => Math.round(x * 10) / 10;
const keyOf = (date) => (typeof date === 'string' ? date.slice(0, 10) : toDateKey(date));

function daysBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

export const fmtSpeed = (mph) => Number(mph).toFixed(1);
export const fmtSet = ({ speedMph, inclinePct }) => `${fmtSpeed(speedMph)} mph @ ${inclinePct}%`;

export function fmtDur(sec) {
  if (sec < 60) return `${sec} s`;
  return `${Math.round((sec / 60) * 10) / 10} min`;
}

// Sessions of one type, oldest first (log order breaks same-day ties).
export function historyOf(type, sessions) {
  return (sessions || [])
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s && s.type === type && s.date)
    .sort((a, b) => a.s.date.localeCompare(b.s.date) || a.i - b.i)
    .map(({ s }) => s);
}

const withSpeed = (list) => list.filter((s) => s.speedMph > 0);

// ---------- Easy ladder ----------

export function easyUp({ speedMph, inclinePct }) {
  if (speedMph < EASY_FAST_WALK) return { speedMph: r1(speedMph + 0.1), inclinePct };
  if (inclinePct < EASY_MAX_INCLINE) return { speedMph, inclinePct: Math.min(EASY_MAX_INCLINE, Math.floor(inclinePct) + 1) };
  if (speedMph < EASY_MAX_SPEED) return { speedMph: r1(speedMph + 0.1), inclinePct };
  return null;
}

export function easyDown({ speedMph, inclinePct }) {
  if (inclinePct >= 1) return { speedMph, inclinePct: Math.max(0, Math.ceil(inclinePct) - 1) };
  return { speedMph: Math.max(MIN_SPEED, r1(speedMph - 0.2)), inclinePct };
}

function changeWord(from, to) {
  if (to.speedMph !== from.speedMph) {
    const d = r1(to.speedMph - from.speedMph);
    return `${d > 0 ? '+' : ''}${fmtSpeed(d)} mph`;
  }
  const d = to.inclinePct - from.inclinePct;
  return `${d > 0 ? '+' : ''}${d}% incline`;
}

const sameSetting = (a, b) => a && b && a.speedMph === b.speedMph && (a.inclinePct ?? 0) === (b.inclinePct ?? 0);

function prescribeEasy(slot, sessions, today) {
  const hist = withSpeed(historyOf('easy', sessions));
  if (hist.length === 0) {
    return {
      ...DEFAULTS.easy,
      action: 'first',
      last: null,
      message: `First easy session: ${fmtSet(DEFAULTS.easy)}. It should feel RPE 4–5 — full sentences. If it doesn't after 5 minutes, adjust and log what you actually ran; the next one starts from there.`
    };
  }
  const last = hist[hist.length - 1];
  const prev = hist.length > 1 ? hist[hist.length - 2] : null;
  const cur = { speedMph: last.speedMph, inclinePct: last.inclinePct ?? 0 };
  const set = fmtSet(cur);
  const out = (rx, action, message) => ({ ...rx, action, message, last });

  const gap = daysBetween(last.date, today);
  if (gap > STALE_DAYS) {
    const d = easyDown(cur);
    return out(d, 'restart', `↺ ${Math.round(gap / 7)} weeks since your last easy session (${set}). Ease back in one step lighter at ${fmtSet(d)}; it climbs again from there.`);
  }
  if (last.pain) {
    const d = easyDown(cur);
    return out(d, 'down', `↓ ${fmtSet(d)} (${changeWord(cur, d)}). You logged pain last time — easier until it's gone. If it keeps hurting, get it checked.`);
  }
  if (last.rpe >= 7) {
    const d = easyDown(cur);
    return out(d, 'down', `↓ ${fmtSet(d)} (${changeWord(cur, d)}). Last easy session was RPE ${last.rpe}. Easy days stay at 4–5 so you recover for the hard ones.`);
  }
  const plannedMin = last.rx?.minutes;
  if (plannedMin && last.minutes < plannedMin - 2) {
    return out(cur, 'hold', `→ Same setting, ${set}. You stopped at ${last.minutes} of ${plannedMin} min — finish the full session here before it gets harder.`);
  }
  const twiceHere = sameSetting(prev, last);
  if (last.rpe === 6) {
    if (twiceHere && prev.rpe >= 6) {
      const d = easyDown(cur);
      return out(d, 'down', `↓ ${fmtSet(d)} (${changeWord(cur, d)}). Two easy sessions in a row at RPE 6 — one step easier so easy stays easy.`);
    }
    return out(cur, 'hold', `→ Same setting, ${set}. RPE 6 is a touch hot for an easy day; if it's 6 again, it steps back.`);
  }
  const longer = plannedMin != null && slot.minutes > plannedMin;
  if (last.rpe <= 4 || (last.rpe === 5 && twiceHere && prev.rpe <= 5 && !longer)) {
    const up = easyUp(cur);
    if (!up) {
      return out(cur, 'cap', `⤒ ${set} at RPE ${last.rpe} — the top of the walking ladder. Next step: make this an easy jog at 5.0–5.5 mph @ 1% and log the jog speed.`);
    }
    const why = last.rpe <= 4 ? `felt RPE ${last.rpe}` : 'was RPE 5 twice in a row';
    return out(up, 'up', `↑ ${fmtSet(up)} (${changeWord(cur, up)}). Your last easy session at ${set} ${why}. Same effort, a little more work — that's the overload.`);
  }
  if (longer) {
    return out(cur, 'hold', `→ Same setting, ${set}. This one is ${slot.minutes} min, up from ${plannedMin} — the extra time is this week's progression.`);
  }
  return out(cur, 'hold', `→ Same setting, ${set}. RPE 5 is right on target; one more at RPE 5 or lower here and it steps up.`);
}

// ---------- Intervals ----------

function seedFor(type, sessions) {
  const seed = SEEDS[type];
  if (!seed) return null;
  const src = withSpeed(historyOf(seed.from, sessions));
  if (!src.length) return null;
  const base = src[src.length - 1].speedMph;
  return { from: seed.from, base, speedMph: Math.min(MAX_SPEED[type], Math.max(MIN_SPEED, r1(base + seed.offset))) };
}

function prescribeIntervals(slot, sessions, today) {
  const type = slot.type;
  const target = TARGET_RPE[type];
  const label = typeLabel(type);
  const work = WORK_WORD[type];
  const hist = withSpeed(historyOf(type, sessions));

  if (hist.length === 0) {
    const seed = seedFor(type, sessions);
    const rx = { speedMph: seed ? seed.speedMph : DEFAULTS[type].speedMph, inclinePct: DEFAULTS[type].inclinePct };
    const from = seed ? ` — set from your last ${typeLabel(seed.from)} (${fmtSpeed(seed.base)} mph)` : '';
    return {
      ...rx,
      action: 'first',
      last: null,
      message: `First ${label}: ${work} parts at ${fmtSet(rx)}${from}. They should feel RPE ${target}. If the first rep is way off, adjust and log what you actually ran; the next one starts from there.`
    };
  }

  const last = hist[hist.length - 1];
  const cur = { speedMph: last.speedMph, inclinePct: last.inclinePct ?? DEFAULTS[type].inclinePct };
  const out = (rx, action, message) => ({ ...rx, action, message, last });
  const down = { ...cur, speedMph: Math.max(MIN_SPEED, r1(cur.speedMph - 0.2)) };
  const s = fmtSpeed(cur.speedMph);

  const gap = daysBetween(last.date, today);
  if (gap > STALE_DAYS) {
    return out(down, 'restart', `↺ ${Math.round(gap / 7)} weeks since your last ${label} (${s} mph). Ease back in at ${fmtSpeed(down.speedMph)} mph; it climbs again from there.`);
  }
  if (last.pain) {
    const tip = type === 'runwalk' ? 'walk the jog parts until it’s gone' : 'back off until it’s gone';
    return out(down, 'down', `↓ ${fmtSpeed(down.speedMph)} mph. You logged pain last time — ${tip}. If it keeps hurting, get it checked.`);
  }

  const planned = last.intervalsPlanned;
  const done = last.intervalsDone;
  const missed = planned != null && done != null ? planned - done : 0;
  if (missed >= 2) {
    return out(down, 'down', `↓ ${fmtSpeed(down.speedMph)} mph. You finished ${done} of ${planned} reps at ${s} — drop 0.2 mph and complete every rep before speed climbs again.`);
  }
  if (missed === 1) {
    return out(cur, 'hold', `→ Same speed, ${s} mph. ${done} of ${planned} reps last time — get all of them here first.`);
  }
  const rpe = last.rpe;
  if (rpe >= target + 2) {
    return out(down, 'down', `↓ ${fmtSpeed(down.speedMph)} mph. RPE ${rpe} is well past the target of ${target} — step back so every rep is repeatable.`);
  }
  if (slot.recovery) {
    return out(cur, 'hold', `→ Same speed, ${s} mph. Recovery week: fewer reps, no speed jump.`);
  }
  if (rpe === target + 1) {
    return out(cur, 'hold', `→ Same speed, ${s} mph. RPE ${rpe} is one notch over the target of ${target}; same again until it settles.`);
  }

  const lastVol = planned != null && last.rx?.workSec ? planned * last.rx.workSec : null;
  const thisVol = (slot.intervals || 0) * (slot.workSec || 0);
  const longer = lastVol != null && thisVol > lastVol;
  if (longer && rpe > target - 2) {
    return out(cur, 'hold', `→ Same speed, ${s} mph. This session is longer than last time (${slot.intervals} × ${fmtDur(slot.workSec)} vs ${planned} × ${fmtDur(last.rx.workSec)}) — the extra work is this week's progression.`);
  }

  const step = longer || rpe === target ? 0.1 : 0.2;
  const next = Math.min(MAX_SPEED[type], r1(cur.speedMph + step));
  if (next === cur.speedMph) {
    if (cur.inclinePct < MAX_INTERVAL_INCLINE) {
      const inc = { ...cur, inclinePct: Math.floor(cur.inclinePct) + 1 };
      return out(inc, 'cap', `⤒ ${s} mph is the speed cap for ${label}, so incline is the overload now: ${fmtSet(inc)}.`);
    }
    return out(cur, 'cap', `⤒ ${fmtSet(cur)} is the top of the ${label} ladder. Hold here; the plan's longer sessions keep it moving.`);
  }
  const all = planned != null ? `All ${planned} reps` : 'Every rep';
  const why = rpe < target ? `at RPE ${rpe}, under the target of ${target}` : `at RPE ${rpe}, right on target`;
  return out({ ...cur, speedMph: next }, 'up', `↑ +${fmtSpeed(step)} mph → ${fmtSpeed(next)} mph. ${all} done ${why}. More speed at the same effort is the fitness gain.`);
}

// ---------- Mile test ----------

function prescribeTest(sessions) {
  const tests = historyOf('test', sessions).filter((s) => s.mileTimeSec > 0);
  const last = tests.length ? tests[tests.length - 1] : null;
  if (!last) {
    return {
      ...DEFAULTS.test,
      action: 'first',
      last: null,
      message: `Baseline: start at ${fmtSet(DEFAULTS.test)} and adjust by feel. Run the mile as fast as you can hold all the way (RPE 9). This time sets every comparison after it.`
    };
  }
  const best = Math.min(...tests.map((t) => t.mileTimeSec));
  const pace = Math.min(12, Math.max(4, r1(3600 / last.mileTimeSec)));
  return {
    speedMph: pace,
    inclinePct: DEFAULTS.test.inclinePct,
    action: 'hold',
    last,
    message: `Start at ${fmtSpeed(pace)} mph — your last mile's pace (${formatMileTime(last.mileTimeSec)}). Hold it; speed up in the last quarter if you have it. Beat ${formatMileTime(best)}. Keep the day before easy.`
  };
}

// ---------- Session text ----------

export function stepsFor(slot, rx) {
  const walk = `walk · ${fmtSet(WALK)}`;
  if (slot.type === 'easy') return [{ label: `${slot.minutes} min`, text: `incline walk · ${fmtSet(rx)}` }];
  if (slot.type === 'test') {
    return [
      { label: '5 min', text: walk },
      { label: '1 mile', text: `start ${fmtSet(rx)} — as hard as you can hold` },
      { label: '10 min', text: 'walk · 3.3 mph @ 8%' }
    ];
  }
  return [
    { label: `${slot.warm} min`, text: slot.type === 'fourByFour' ? `easy · ${walk}, last 3 min easy jog` : walk },
    {
      label: `${slot.intervals} ×`,
      text: `${fmtDur(slot.workSec)} ${WORK_WORD[slot.type]} · ${fmtSet(rx)}`,
      sub: `then ${fmtDur(slot.restSec)} walk · ${fmtSpeed(WALK.speedMph)} mph`
    },
    { label: `${slot.cool} min`, text: walk }
  ];
}

export function summaryFor(slot, rx) {
  if (slot.type === 'easy') return `${slot.minutes} min · ${fmtSet(rx)}`;
  if (slot.type === 'test') return `${slot.label || 'Mile test'} · start ${fmtSet(rx)}`;
  return `${slot.intervals} × ${fmtDur(slot.workSec)} ${WORK_WORD[slot.type]} @ ${fmtSpeed(rx.speedMph)} mph`;
}

// One planned slot → { speedMph, inclinePct, action, message, last, steps, summary },
// or null for types with no prescription ('other', 'legacy').
export function prescribe(slot, sessions, today = new Date()) {
  if (!slot) return null;
  const day = keyOf(today);
  let core;
  if (slot.type === 'easy') core = prescribeEasy(slot, sessions, day);
  else if (slot.type === 'test') core = prescribeTest(sessions);
  else if (INTERVAL_TYPES.includes(slot.type)) core = prescribeIntervals(slot, sessions, day);
  else return null;
  return { ...core, type: slot.type, steps: stepsFor(slot, core), summary: summaryFor(slot, core) };
}

// "Last:" line for the session card, lift-tab style.
export function lastLine(session) {
  if (!session) return '';
  const bits = [];
  if (session.speedMph > 0) bits.push(fmtSet({ speedMph: session.speedMph, inclinePct: session.inclinePct ?? 0 }));
  if (session.intervalsDone != null) bits.push(`${session.intervalsDone}${session.intervalsPlanned != null ? `/${session.intervalsPlanned}` : ''} reps`);
  bits.push(`${session.minutes} min`);
  if (session.mileTimeSec) bits.push(`mile ${formatMileTime(session.mileTimeSec)}`);
  if (session.rpe != null) bits.push(`RPE ${session.rpe}`);
  if (session.pain) bits.push('pain');
  return bits.join(' · ');
}
