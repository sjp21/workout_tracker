import { describe, it, expect } from 'vitest';
import { migrate, defaultState, defaultProgress, CURRENT_SCHEMA, MIGRATIONS } from './migrations.js';

describe('migrations', () => {
  it('defaultState carries CURRENT_SCHEMA', () => {
    expect(defaultState().schemaVersion).toBe(CURRENT_SCHEMA);
  });

  it('migrate is identity at CURRENT_SCHEMA', () => {
    const s = defaultState();
    expect(migrate(s)).toEqual(s);
  });

  it('migrate returns null on garbage', () => {
    expect(migrate(null)).toBeNull();
    expect(migrate(undefined)).toBeNull();
  });

  it('v1 → v2 adds the default cardio block and preserves the rest', () => {
    const v1 = { ...defaultState(), schemaVersion: 1, history: { dbBench: [{ date: '2026-06-01', sets: [] }] } };
    delete v1.cardio;
    const out = migrate(v1);
    expect(out.schemaVersion).toBe(CURRENT_SCHEMA);
    expect(out.cardio).toEqual({
      weeklyTargetMin: 60,
      vigorousUnlocked: false,
      targetHistory: [],
      sessions: []
    });
    expect(out.history.dbBench).toHaveLength(1);
  });

  it('v2 → v3 copies legacy cardio sessions into progress and leaves cardio alone', () => {
    const cardio = {
      weeklyTargetMin: 66,
      vigorousUnlocked: false,
      targetHistory: [{ week: '2026-11-16', target: 60 }],
      sessions: [
        { date: '2026-11-18', minutes: 30, rpe: 3, mood: 'better', note: 'mile 8:42' },
        { date: '2026-11-20', minutes: 40, rpe: 4, distanceKm: 4.2 }
      ]
    };
    const v2 = { ...defaultState(), schemaVersion: 2, cardio: structuredClone(cardio) };
    delete v2.progress;
    const out = migrate(v2);
    expect(out.schemaVersion).toBe(3);
    expect(out.cardio).toEqual(cardio);
    expect(out.progress.planStartWeek).toBe('2026-11-30');
    expect(out.progress.waist).toEqual([]);
    expect(out.progress.sessions).toHaveLength(2);
    const [a, b] = out.progress.sessions;
    expect(a).toEqual({ id: 'legacy-2026-11-18-0', date: '2026-11-18', type: 'legacy', minutes: 30, rpe: 3, legacyMood: 'better', note: 'mile 8:42' });
    expect(b.type).toBe('legacy');
    expect(b.distanceKm).toBe(4.2);
    expect(b.legacyMood).toBeUndefined();
    expect(b.mileTimeSec).toBeUndefined(); // mile times in notes are not parsed
  });

  it('v2 → v3 with no cardio block yields an empty progress log', () => {
    const v2 = { ...defaultState(), schemaVersion: 2 };
    delete v2.cardio;
    delete v2.progress;
    expect(migrate(v2).progress).toEqual(defaultProgress());
  });

  it('defaultState has an empty progress block', () => {
    expect(defaultState().progress).toEqual({ planStartWeek: '2026-11-30', sessions: [], waist: [] });
  });

  it('migration steps are contiguous (from + 1 === to)', () => {
    MIGRATIONS.forEach((m) => expect(m.to).toBe(m.from + 1));
  });

  it('migration "from" values are unique', () => {
    const froms = MIGRATIONS.map((m) => m.from);
    expect(new Set(froms).size).toBe(froms.length);
  });
});
