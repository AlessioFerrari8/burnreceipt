/**
 * What: picks the receipt's "CASHIER" title from a few fixed rules, first match wins.
 * Why: a title people are happy to share (spec §7.2), computed from numbers only.
 * Thresholds are chosen by eye (spec open question 6) and kept here, commented,
 * so they are easy to tune.
 */
import { formatDuration, formatPct } from './format';

const HOUR = 3_600_000;
const NIGHT_SHARE = 0.25; // rule 1: >= 25% of active time between 00:00 and 04:59
const CONDUCTOR_SHARE = 0.4; // rule 2: >= 40% of output tokens written by subagents...
const PROMPTS_PER_AGENT_CALL = 5; // ...or >= 1 Agent call every 5 prompts
const MARATHON_MS = 4 * HOUR; // rule 3: longest session >= 4 h of active time
const WEEKEND_SHARE = 0.4; // rule 4: >= 40% of active time on Saturday/Sunday
const SPRINT_MEDIAN_MS = 10 * 60_000; // rule 5: median session < 10 min...
const SPRINT_MIN_SESSIONS = 30; // ...and at least 30 sessions

export interface PersonaInput {
  activeMs: number;
  nightMs: number;
  weekendMs: number;
  subagentShare: number;
  agentCalls: number;
  prompts: number;
  longestSessionMs: number;
  medianSessionMs: number;
  sessions: number;
}

export function pickPersona(p: PersonaInput): { title: string; reason: string } {
  const share = (ms: number) => (p.activeMs > 0 ? ms / p.activeMs : 0);
  if (share(p.nightMs) >= NIGHT_SHARE) {
    return {
      title: 'Night Owl',
      reason: `${formatPct(share(p.nightMs))} of your active time was between midnight and 5am`,
    };
  }
  if (p.subagentShare >= CONDUCTOR_SHARE) {
    return {
      title: 'Conductor',
      reason: `${formatPct(p.subagentShare)} of the tokens were written by subagents`,
    };
  }
  if (p.agentCalls > 0 && p.agentCalls * PROMPTS_PER_AGENT_CALL >= p.prompts) {
    return {
      title: 'Conductor',
      reason: `${p.agentCalls} subagent calls for ${p.prompts} prompts`,
    };
  }
  if (p.longestSessionMs >= MARATHON_MS) {
    return {
      title: 'Marathoner',
      reason: `Your longest session had ${formatDuration(p.longestSessionMs)} of active time`,
    };
  }
  if (share(p.weekendMs) >= WEEKEND_SHARE) {
    return {
      title: 'Weekend Warrior',
      reason: `${formatPct(share(p.weekendMs))} of your active time was on weekends`,
    };
  }
  if (p.medianSessionMs < SPRINT_MEDIAN_MS && p.sessions >= SPRINT_MIN_SESSIONS) {
    return {
      title: 'Sprinter',
      reason: `${p.sessions} sessions, ${formatDuration(p.medianSessionMs)} each (median)`,
    };
  }
  return { title: 'Steady Hand', reason: 'No extremes: a steady month with the agent' };
}
