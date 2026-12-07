/**
 * What: tests for the yearly persona rules (order, thresholds, the number in the reason).
 * Why: the title is the most shared line of the yearly wrapped; an empty year must still get one.
 */
import { describe, expect, it } from 'vitest';
import { pickYearPersona } from '../src/persona-year';
import type { YearStats } from '../src/types';

type Input = Parameters<typeof pickYearPersona>[0];

function hours(night: number, day: number): number[] {
  const h = new Array<number>(24).fill(0);
  h[2] = night;
  h[14] = day;
  return h;
}

function base(o: Partial<Input> = {}): Input {
  const y = {
    year: 2026,
    prompts: 100,
    hourPrompts: hours(0, 100),
    weekdayPrompts: [20, 20, 20, 20, 20, 0, 0],
    longestStreak: 3,
    activeDays: 40,
    projects: { count: 3, top: [] },
  } as unknown as Omit<YearStats, 'persona'>;
  return { ...y, ...o };
}

describe('pickYearPersona', () => {
  it('Night Owl at >= 25% of prompts between midnight and 5am', () => {
    const p = pickYearPersona(base({ hourPrompts: hours(25, 75) }));
    expect(p.title).toBe('Night Owl');
    expect(p.reason).toContain('25%');
    expect(pickYearPersona(base({ hourPrompts: hours(24, 76) })).title).not.toBe('Night Owl');
  });

  it('Weekend Warrior at >= 40% of prompts on Saturday and Sunday', () => {
    const p = pickYearPersona(base({ weekdayPrompts: [12, 12, 12, 12, 12, 20, 20] }));
    expect(p.title).toBe('Weekend Warrior');
    expect(p.reason).toContain('40%');
  });

  it('Night Owl wins over Weekend Warrior', () => {
    const p = pickYearPersona(
      base({ hourPrompts: hours(50, 50), weekdayPrompts: [0, 0, 0, 0, 0, 50, 50] }),
    );
    expect(p.title).toBe('Night Owl');
  });

  it('Streak Machine at a 30-day streak', () => {
    const p = pickYearPersona(base({ longestStreak: 30 }));
    expect(p.title).toBe('Streak Machine');
    expect(p.reason).toContain('30');
    expect(pickYearPersona(base({ longestStreak: 29 })).title).not.toBe('Streak Machine');
  });

  it('Polyglot Builder at 15 projects', () => {
    const p = pickYearPersona(base({ projects: { count: 15, top: [] } }));
    expect(p.title).toBe('Polyglot Builder');
    expect(p.reason).toContain('15');
  });

  it('Daily Driver at 200 active days', () => {
    const p = pickYearPersona(base({ activeDays: 200 }));
    expect(p.title).toBe('Daily Driver');
    expect(p.reason).toContain('200');
  });

  it('Steady Shipper otherwise, also with no prompts at all', () => {
    expect(pickYearPersona(base()).title).toBe('Steady Shipper');
    const empty = pickYearPersona(
      base({
        prompts: 0,
        hourPrompts: new Array<number>(24).fill(0),
        weekdayPrompts: new Array<number>(7).fill(0),
        longestStreak: 0,
        activeDays: 0,
        projects: { count: 0, top: [] },
      }),
    );
    expect(empty.title).toBe('Steady Shipper');
    expect(empty.reason).not.toMatch(/NaN|undefined/);
  });
});
