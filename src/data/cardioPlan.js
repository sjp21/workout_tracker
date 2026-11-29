// 12-week treadmill ramp-up plan as data — the cardio equivalent of PROGRAM.
// The plan fixes the *structure* of each session (minutes, reps, work/rest
// lengths); the speeds and inclines come from src/lib/cardioRx.js, which sets
// them from what you actually ran last time, the way progression.js sets
// dumbbell weights.
//
// Plan weeks advance when you finish a week (see planSchedule in
// src/lib/progress.js), not by the calendar. Week 0 is the baseline week right
// before progress.planStartWeek. Optional sessions never count toward a week's
// planned total.

const easy = (minutes) => ({ type: 'easy', minutes });

// warm/cool are walking minutes either side of the interval block.
const intervals = (type, reps, workSec, restSec, warm = 5, cool = 5) => ({
  type,
  intervals: reps,
  workSec,
  restSec,
  warm,
  cool,
  minutes: Math.round(warm + cool + (reps * (workSec + restSec)) / 60)
});

const runwalk = (jogMin) => intervals('runwalk', 6, jogMin * 60, 60);
const hiit = (reps) => intervals('hiit', reps, 60, 120);
const fourByFour = () => intervals('fourByFour', 4, 240, 180, 10, 5);
const short = () => ({ ...intervals('short', 8, 30, 90), optional: true });
const test = (label) => ({ type: 'test', minutes: 30, label });

export const PLAN = [
  { week: 0, phase: 'Baseline', sessions: [test('Baseline mile')] },
  { week: 1, phase: 'Base', sessions: [easy(25), runwalk(2), easy(30)] },
  { week: 2, phase: 'Base', sessions: [easy(30), runwalk(2.5), easy(30)] },
  { week: 3, phase: 'Base', sessions: [easy(35), runwalk(3), easy(35)] },
  { week: 4, phase: 'Build', sessions: [easy(30), hiit(6), easy(30)] },
  { week: 5, phase: 'Build', sessions: [easy(35), hiit(7), easy(35)] },
  { week: 6, phase: 'Build', sessions: [easy(35), hiit(8), test('Mile retest')] },
  { week: 7, phase: 'Build (recovery)', recovery: true, sessions: [easy(30), hiit(5), easy(30)] },
  { week: 8, phase: 'Develop', sessions: [easy(35), fourByFour(), easy(35)] },
  { week: 9, phase: 'Develop', sessions: [easy(40), fourByFour(), easy(40), short()] },
  { week: 10, phase: 'Develop', sessions: [easy(40), fourByFour(), easy(45), short()] },
  { week: 11, phase: 'Develop', sessions: [easy(45), fourByFour(), easy(45), short()] },
  { week: 12, phase: 'Develop', sessions: [easy(40), fourByFour(), test('Final mile test')] }
];

export const PLAN_WEEKS = 12;

export const INTENSITY_GUIDE = {
  easy: 'RPE 4–5. You can speak full sentences.',
  jog: 'Run-walk jogs: RPE ~6. Short sentences.',
  hard: 'Hard bouts: RPE 8. A few words at a time.'
};

// Target session RPE per type: what the engine steers toward.
export const TARGET_RPE = { easy: 5, runwalk: 6, hiit: 8, fourByFour: 8, short: 8, test: 9 };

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
