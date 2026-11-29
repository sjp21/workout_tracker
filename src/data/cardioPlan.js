// 12-week treadmill ramp-up plan as data. Week 1 starts on
// progress.planStartWeek (Monday 2026-11-30); week 0 is the baseline week
// before it. `type` drives plan matching in src/lib/progress.js, `target` is
// the text shown in the Progress tab, `minutes` and `intervals` prefill the log
// form. Optional sessions never count toward a week's planned total.

const EASY_WALK = 'Incline walk 3.3 mph @ 8% · RPE 4–5 · full sentences';
const EASY_ANY = 'Incline walk 3.2–3.5 mph @ 8–10%, or easy jog 5.0–5.5 mph @ 1% · RPE 4–5';
const MILE_TEST = '5 min walk 3.0 mph → 1 mile at 3.5% incline from 6.0 mph → 10 min walk 3.3 mph @ 8%';

const easy = (minutes, target = EASY_ANY) => ({ type: 'easy', minutes, target });

const runwalk = (jogMin) => ({
  type: 'runwalk',
  minutes: 10 + 6 * (jogMin + 1),
  intervals: 6,
  target: `5 min walk → 6 × (${jogMin} min jog 5.5 mph @ 1% / 1 min walk 3.0) → 5 min walk`
});

const hiit = (reps) => ({
  type: 'hiit',
  minutes: 10 + reps * 3,
  intervals: reps,
  target: `5 min walk → ${reps} × (1 min hard, RPE 8 / 2 min walk 3.0) → 5 min walk`
});

const fourByFour = () => ({
  type: 'fourByFour',
  minutes: 43,
  intervals: 4,
  target: '10 min easy → 4 × (4 min hard, RPE 8 / 3 min easy walk) → 5 min walk'
});

const short = () => ({
  type: 'short',
  minutes: 26,
  intervals: 8,
  optional: true,
  target: '5 min walk → 8 × (30 s fast, RPE 8–9 / 90 s walk) → 5 min walk'
});

const test = (label) => ({ type: 'test', minutes: 30, target: `${label}: ${MILE_TEST}` });

export const PLAN = [
  { week: 0, phase: 'Baseline', sessions: [test('Baseline mile')] },
  { week: 1, phase: 'Base', sessions: [easy(25, EASY_WALK), runwalk(2), easy(30, EASY_WALK)] },
  { week: 2, phase: 'Base', sessions: [easy(30, EASY_WALK), runwalk(2.5), easy(30, EASY_WALK)] },
  { week: 3, phase: 'Base', sessions: [easy(35, EASY_WALK), runwalk(3), easy(35, EASY_WALK)] },
  { week: 4, phase: 'Build', sessions: [easy(30), hiit(6), easy(30)] },
  { week: 5, phase: 'Build', sessions: [easy(35), hiit(7), easy(35)] },
  { week: 6, phase: 'Build', sessions: [easy(35), hiit(8), test('Mile retest')] },
  { week: 7, phase: 'Build (recovery)', sessions: [easy(30), hiit(5), easy(30)] },
  { week: 8, phase: 'Develop', sessions: [easy(35), fourByFour(), easy(35)] },
  { week: 9, phase: 'Develop', sessions: [easy(40), fourByFour(), easy(40), short()] },
  { week: 10, phase: 'Develop', sessions: [easy(40), fourByFour(), easy(45), short()] },
  { week: 11, phase: 'Develop', sessions: [easy(45), fourByFour(), easy(45), short()] },
  { week: 12, phase: 'Develop', sessions: [easy(40), fourByFour(), test('Final mile test')] }
];

export const PLAN_WEEKS = 12;

export const INTENSITY_GUIDE = {
  easy: 'RPE 4–5. Full sentences. Incline walk 3.2–3.5 mph @ 8–10%, or easy jog 5.0–5.5 mph @ 1%.',
  hard: 'RPE 8. A few words at a time. ~7.0–7.5 mph @ 1%, or hill walk 4.0 mph @ 12%.'
};

// Display labels for session types, in log-form order.
export const SESSION_TYPES = [
  { key: 'easy', label: 'Easy' },
  { key: 'runwalk', label: 'Run-walk' },
  { key: 'hiit', label: 'HIIT' },
  { key: 'fourByFour', label: '4×4' },
  { key: 'short', label: 'Short' },
  { key: 'test', label: 'Test' },
  { key: 'other', label: 'Other' }
];

export const INTERVAL_TYPES = ['runwalk', 'hiit', 'fourByFour', 'short'];

export function typeLabel(type) {
  if (type === 'legacy') return 'Legacy';
  return SESSION_TYPES.find((t) => t.key === type)?.label ?? type;
}
