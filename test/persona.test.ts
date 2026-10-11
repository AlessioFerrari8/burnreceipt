/**
 * What: tests for the receipt's persona title rules.
 * Why: rule order and thresholds decide what users share; a zero month must
 * still give a title with no NaN in the reason (Review Focus 9).
 */
import { describe, expect, it } from 'vitest';
import { type PersonaInput, pickPersona } from '../src/persona';

const H = 3_600_000;
const base: PersonaInput = {
  activeMs: 40 * H,
  nightMs: 0,
  weekendMs: 0,
  subagentShare: 0,
  agentCalls: 0,
  prompts: 500,
  longestSessionMs: H,
  medianSessionMs: 30 * 60_000,
  sessions: 50,
};

describe('persona', () => {
  it('Night Owl at >= 25% of active time after midnight', () => {
    const p = pickPersona({ ...base, nightMs: 10 * H });
    expect(p.title).toBe('Night Owl');
    expect(p.reason).toBe('25% of your active time was between midnight and 5am');
  });

  it('Conductor by subagent share or by Agent calls per prompt', () => {
    expect(pickPersona({ ...base, subagentShare: 0.4 }).title).toBe('Conductor');
    expect(pickPersona({ ...base, agentCalls: 100 }).title).toBe('Conductor');
    expect(pickPersona({ ...base, agentCalls: 99 }).title).not.toBe('Conductor');
  });

  it('Marathoner with a 4h session', () => {
    expect(pickPersona({ ...base, longestSessionMs: 4 * H }).title).toBe('Marathoner');
  });

  it('Weekend Warrior at >= 40% on weekends', () => {
    expect(pickPersona({ ...base, weekendMs: 16 * H }).title).toBe('Weekend Warrior');
  });

  it('Sprinter: short median and many sessions', () => {
    expect(pickPersona({ ...base, medianSessionMs: 9 * 60_000, sessions: 30 }).title).toBe(
      'Sprinter',
    );
    expect(pickPersona({ ...base, medianSessionMs: 9 * 60_000, sessions: 29 }).title).toBe(
      'Steady Hand',
    );
  });

  it('rules fire in order: Night Owl beats Conductor', () => {
    expect(pickPersona({ ...base, nightMs: 20 * H, subagentShare: 0.9 }).title).toBe('Night Owl');
  });

  it('defaults to Steady Hand, also with zero activity', () => {
    expect(pickPersona(base).title).toBe('Steady Hand');
    const zero = pickPersona({
      ...base,
      activeMs: 0,
      prompts: 0,
      sessions: 0,
      longestSessionMs: 0,
      medianSessionMs: 0,
    });
    expect(zero.title).toBe('Steady Hand');
    expect(zero.reason).not.toContain('NaN');
    // Shares of zero active time are 0, never Infinity.
    expect(pickPersona({ ...base, activeMs: 0, nightMs: H, weekendMs: H }).title).toBe(
      'Steady Hand',
    );
  });
});
