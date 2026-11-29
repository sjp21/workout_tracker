import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ctx } from './ctx.js';
import { defaultState } from '../storage/migrations.js';
import { renderToday } from './today.js';
import { renderFuel } from './fuel.js';
import { renderTabs, renderDay } from './train.js';
import { renderProgress } from './progress.js';

// Smoke tests: render each tab with default state and verify expected sentinel
// text is in the DOM. Doesn't simulate clicks — just guards against import-
// time errors and dumb template typos.

beforeEach(() => {
  document.body.innerHTML = `
    <div id="syncStatus"></div>
    <div id="todayView"></div>
    <div id="trainView" style="display:none;"><div id="dayTabs"></div><div id="dayView"></div></div>
    <div id="nutriView" style="display:none;"></div>
    <div id="progressView" style="display:none;"></div>
    <button id="navHistory"></button>
    <button id="navGuide"></button>
    <button id="navSave"></button>
    <div id="modal"><div id="modalContent"></div></div>
  `;
  ctx.bind(defaultState(), () => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('renderers smoke', () => {
  it('renderToday produces all five cards with no profile', () => {
    renderToday({ goTrain: () => {}, goFuel: () => {} });
    const html = document.getElementById('todayView').innerHTML;
    expect(html).toContain('Weekly weigh-in');
    expect(html).toContain("Today's training");
    expect(html).toContain('Progress');
    expect(html).toMatch(/Start cardio|Open Progress/);
    expect(html).not.toContain('Log session');
    expect(html).toContain('Fuel');
    expect(html).toContain('Weekly volume');
  });

  it('Today Progress card links to the Progress tab and leaves state.cardio alone', () => {
    let went = false;
    const before = structuredClone(ctx.state.cardio);
    renderToday({ goTrain: () => {}, goFuel: () => {}, goProgress: () => { went = true; } });
    document.querySelector('[data-action="goProgress"]').click();
    expect(went).toBe(true);
    expect(ctx.state.cardio).toEqual(before);
  });

  it('Today Progress card shows week 1 done/planned and the next target', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 1, 9)); // Tue Dec 1, plan week 1
    ctx.state.progress.sessions.push({ id: 'a', date: '2026-11-30', type: 'easy', minutes: 25, rpe: 4 });
    renderToday({ goTrain: () => {}, goFuel: () => {}, goProgress: () => {} });
    const html = document.getElementById('todayView').innerHTML;
    expect(html).toContain('Week 1');
    expect(html).toContain('/ 3 done this week');
    expect(html).toContain('Next: Run-walk · 6 × 2 min jog @ 5.5 mph');
  });

  it('renderToday shows fueled card when profile set', () => {
    ctx.state.profile = { weightLb: 190, heightIn: 72, age: 30, sex: 'male', activity: 'moderate', goal: 'cut' };
    renderToday({ goTrain: () => {}, goFuel: () => {} });
    const html = document.getElementById('todayView').innerHTML;
    expect(html).toContain('Protein');
    expect(html).toContain('kcal');
  });

  it('renderTabs + renderDay produces program day', () => {
    renderTabs();
    renderDay();
    expect(document.getElementById('dayTabs').children.length).toBe(4);
    expect(document.getElementById('dayView').innerHTML).toContain('Upper A');
  });

  it('renderFuel shows profile setup when no profile', () => {
    renderFuel({ openHistory: () => {} });
    const html = document.getElementById('nutriView').innerHTML;
    expect(html).toContain('Set up your profile');
  });

  it('renderFuel shows collapsible food categories when profile set', () => {
    ctx.state.profile = { weightLb: 190, heightIn: 72, age: 30, sex: 'male', activity: 'moderate', goal: 'cut' };
    renderFuel({ openHistory: () => {} });
    const html = document.getElementById('nutriView').innerHTML;
    expect(html).toContain('food-cat-group');
    expect(html).toContain('Protein');
    expect(html).toContain('Carbs');
  });

  it('weekly bodyweight log updates state', () => {
    let committed = null;
    ctx.bind(defaultState(), (s) => { committed = s; });
    renderToday({ goTrain: () => {}, goFuel: () => {} });
    const input = document.getElementById('bwInput');
    input.value = '195.5';
    document.getElementById('logBwBtn').click();
    expect(ctx.state.bodyweight.length).toBe(1);
    expect(ctx.state.bodyweight[0].lb).toBe(195.5);
    expect(committed).not.toBeNull();
  });
});

describe('Progress tab', () => {
  const at = (y, m, d) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(y, m - 1, d, 9));
  };
  const view = () => document.getElementById('progressView').innerHTML;

  it('shows the Baseline week with the mile test up next on 2026-11-29', () => {
    at(2026, 11, 29);
    renderProgress();
    expect(view()).toContain('Baseline');
    expect(document.getElementById('upNext').textContent).toContain('start 6.0 mph @ 3.5%');
    expect(document.getElementById('progLogBtn')).not.toBeNull();
  });

  it('shows Week 1 with three sessions and the first easy one up next, prefilled', () => {
    at(2026, 11, 30);
    renderProgress();
    expect(view()).toContain('Week 1 of 12 · Base');
    expect(document.querySelectorAll('.plan-row')).toHaveLength(3);
    expect(document.querySelector('.plan-row.active').dataset.slot).toBe('0');
    expect(document.getElementById('rxSpeed').value).toBe('3.3');
    expect(document.getElementById('rxIncline').value).toBe('8');
    expect(document.getElementById('rxMin').value).toBe('25');
    expect(document.getElementById('upNext').textContent).toContain('First easy session');
  });

  it('saves the prescribed session with one RPE tap, then sets the next one from it', () => {
    at(2026, 11, 30);
    let committed = null;
    ctx.bind(defaultState(), (s) => { committed = s; });
    renderProgress();
    document.querySelector('.rpe-pick[data-val="4"]').click();
    document.getElementById('rxSave').click();

    const [saved] = ctx.state.progress.sessions;
    expect(saved).toMatchObject({
      date: '2026-11-30', type: 'easy', minutes: 25, rpe: 4, speedMph: 3.3, inclinePct: 8,
      rx: { speedMph: 3.3, inclinePct: 8, minutes: 25, planWeek: 1 }
    });
    expect(saved.moodBefore).toBeUndefined();
    expect(committed).not.toBeNull();
    expect(document.getElementById('progFlash').textContent).toContain('Saved ✓ Easy');
    expect(document.querySelector('.plan-row.done')).not.toBeNull();
    expect(document.querySelector('.plan-row.active').dataset.slot).toBe('1'); // run-walk next

    document.querySelector('[data-slot="2"]').click(); // the second easy day
    expect(document.getElementById('rxSpeed').value).toBe('3.4');
    expect(document.getElementById('upNext').textContent).toContain('↑ 3.4 mph @ 8%');
  });

  it('requires an RPE tap', () => {
    at(2026, 11, 30);
    const alerts = [];
    vi.spyOn(window, 'alert').mockImplementation((m) => alerts.push(m));
    renderProgress();
    document.getElementById('rxSave').click();
    expect(alerts[0]).toContain('RPE');
    expect(ctx.state.progress.sessions).toHaveLength(0);
  });

  it('tapping a planned row switches Up next and prefills its reps; steppers adjust', () => {
    at(2026, 11, 30);
    renderProgress();
    document.querySelector('[data-slot="1"]').click();
    expect(document.getElementById('upNext').textContent).toContain('Run-walk');
    expect(document.getElementById('rxMin').value).toBe('28');
    expect(document.getElementById('rxReps').value).toBe('6');
    expect(document.getElementById('rxSpeed').value).toBe('5.5');
    document.querySelector('.step-btn[data-for="rxReps"][data-step="-1"]').click();
    document.querySelector('.step-btn[data-for="rxSpeed"][data-step="0.1"]').click();
    expect(document.getElementById('rxReps').value).toBe('5');
    expect(document.getElementById('rxSpeed').value).toBe('5.6');
    document.querySelector('.rpe-pick[data-val="6"]').click();
    document.getElementById('rxSave').click();
    expect(ctx.state.progress.sessions[0]).toMatchObject({
      type: 'runwalk', speedMph: 5.6, intervalsPlanned: 6, intervalsDone: 5, rx: { intervals: 6, workSec: 120 }
    });
  });

  it('saves moods and rejects a Test without a mile time', () => {
    at(2026, 11, 29);
    const alerts = [];
    vi.spyOn(window, 'alert').mockImplementation((m) => alerts.push(m));
    renderProgress();
    document.querySelector('.rpe-pick[data-val="9"]').click();
    document.querySelector('#upNext .mood-num[data-field="moodBefore"][data-val="6"]').click();
    document.querySelector('#upNext .mood-num[data-field="moodAfter"][data-val="8"]').click();
    document.getElementById('rxSave').click();
    expect(alerts).toHaveLength(1);
    expect(ctx.state.progress.sessions).toHaveLength(0);

    document.getElementById('rxMile').value = '10:42';
    document.getElementById('rxSave').click();
    expect(ctx.state.progress.sessions[0]).toMatchObject({ type: 'test', mileTimeSec: 642, moodBefore: 6, moodAfter: 8, rpe: 9 });
    expect(view()).toContain('Week done ✓ Week 1 starts Monday.');
  });

  it('shows the pain note after saving a painful session', () => {
    at(2026, 11, 30);
    renderProgress();
    document.querySelector('.rpe-pick[data-val="5"]').click();
    document.getElementById('rxPain').click();
    document.getElementById('rxSave').click();
    expect(ctx.state.progress.sessions[0].pain).toBe(true);
    expect(document.getElementById('progFlash').textContent).toContain('Pain logged');
  });

  it('off-plan modal still logs a free-form session', () => {
    at(2026, 11, 30);
    renderProgress();
    document.getElementById('progLogBtn').click();
    expect(document.querySelector('.type-btn.sel').dataset.type).toBe('other');
    document.getElementById('pgMin').value = '20';
    document.getElementById('pgRpe').value = '3';
    document.getElementById('pgSave').click();
    expect(ctx.state.progress.sessions[0]).toMatchObject({ type: 'other', minutes: 20, rpe: 3 });
    expect(document.querySelector('.plan-row.done')).toBeNull();
  });

  it('repeats week 1 when it was mostly skipped', () => {
    at(2026, 12, 8);
    ctx.state.progress.sessions.push({ id: 'a', date: '2026-12-01', type: 'easy', minutes: 25, rpe: 4 });
    renderProgress();
    expect(view()).toContain('Week 1 of 12');
    expect(view()).toContain('Repeating week 1');
  });

  it('deletes a session after confirm', () => {
    at(2026, 11, 30);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    ctx.state.progress.sessions.push({ id: 'x1', date: '2026-11-30', type: 'easy', minutes: 25, rpe: 4 });
    renderProgress();
    document.querySelector('[data-delete="x1"]').click();
    expect(ctx.state.progress.sessions).toHaveLength(0);
  });

  it('waist save adds one entry; saving again the same day replaces it', () => {
    at(2026, 11, 29);
    renderProgress();
    expect(view()).toContain('due');
    document.getElementById('waistInput').value = '34.5';
    document.getElementById('waistSave').click();
    expect(ctx.state.progress.waist).toEqual([{ date: '2026-11-29', inches: 34.5 }]);
    document.getElementById('waistInput').value = '34.25';
    document.getElementById('waistSave').click();
    expect(ctx.state.progress.waist).toEqual([{ date: '2026-11-29', inches: 34.3 }]);
    expect(view()).not.toContain('due-tag');
  });

  it('legacy sessions show in the weeks table minutes but fill no plan slot', () => {
    at(2026, 11, 29);
    ctx.state.progress.sessions.push({ id: 'legacy-2026-11-25-0', date: '2026-11-25', type: 'legacy', minutes: 40, rpe: 3 });
    renderProgress();
    expect(document.querySelector('.plan-row.done')).toBeNull();
    expect(document.querySelector('.weeks-table tbody').textContent).toContain('40');
    expect(view()).toContain('Legacy');
  });

  it('History in Progress mode opens the weeks table', async () => {
    const { openHistory } = await import('./modals.js');
    ctx.state.mode = 'progress';
    openHistory();
    expect(document.getElementById('modalContent').innerHTML).toContain('weeks-table');
  });
});
