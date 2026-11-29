// Migration registry: ordered transforms from prior schemaVersion → next.
// Day-1 baseline is schemaVersion: 1. Each entry runs against state at its
// source version and returns the state at version + 1.
//
// To add a migration: append { from: N, to: N+1, run(state) { ... } }.
// `to` must always equal `from + 1`. Versions must be contiguous.

export const CURRENT_SCHEMA = 3;

// Default cardio block (schemaVersion 2). weeklyTargetMin is engine-managed
// but user-overridable; targetHistory is the engine's append-only weekly
// { week, target } ledger (see src/lib/cardio.js rollTargets).
export function defaultCardio() {
  return {
    weeklyTargetMin: 60,
    vigorousUnlocked: false,
    targetHistory: [],
    sessions: []
  };
}

// Progress tab block (schemaVersion 3): the 12-week treadmill plan log.
// sessions is an append-only log in any order (sort on read); waist is
// [{ date, inches }] with at most one reading per date.
export const PLAN_START_WEEK = '2026-11-30';

export function defaultProgress() {
  return {
    planStartWeek: PLAN_START_WEEK,
    sessions: [],
    waist: []
  };
}

export const MIGRATIONS = [
  {
    from: 1,
    to: 2,
    run(state) {
      return { ...state, cardio: defaultCardio() };
    }
  },
  {
    from: 2,
    to: 3,
    // Copy old cardio sessions into the Progress log as 'legacy' rows. They
    // count toward weekly minutes but never fill a plan slot. state.cardio is
    // left as-is so a rollback to v2 code still finds its data.
    run(state) {
      const old = state.cardio?.sessions || [];
      return {
        ...state,
        progress: {
          ...defaultProgress(),
          sessions: old.map((s, i) => ({
            id: `legacy-${s.date}-${i}`,
            date: s.date,
            type: 'legacy',
            minutes: s.minutes,
            rpe: s.rpe,
            ...(s.mood && { legacyMood: s.mood }),
            ...(s.distanceKm && { distanceKm: s.distanceKm }),
            ...(s.note && { note: s.note })
          }))
        }
      };
    }
  }
];

export function migrate(state) {
  if (!state || typeof state !== 'object') return null;
  let v = state.schemaVersion ?? 0;
  let cur = state;
  while (v < CURRENT_SCHEMA) {
    const step = MIGRATIONS.find((m) => m.from === v);
    if (!step) {
      throw new Error(`No migration from schemaVersion ${v} → ${v + 1}`);
    }
    cur = step.run(cur);
    cur.schemaVersion = step.to;
    v = step.to;
  }
  return cur;
}

export function defaultState() {
  return {
    schemaVersion: CURRENT_SCHEMA,
    mode: 'today',
    currentDayIdx: 0,
    history: {},
    currentSession: {},
    profile: null,
    foodLog: {},
    bodyweight: [],
    cardio: defaultCardio(),
    progress: defaultProgress(),
    uiState: { openFoodCategories: ['Protein'] },
    dirty: false,
    lastSyncedAt: null
  };
}
