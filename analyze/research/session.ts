// A session's commands (analyze/research/loop.ts says what a session is): turning what a person did into what the next round needs, and what the page
// shows. The worker and the API both read the commands, so the rules for them live here once.
import type { Choices, Lead } from './loop';

export type LeadChoice = 'follow' | 'agent' | 'drop';
export const LEAD_CHOICES: readonly LeadChoice[] = ['follow', 'agent', 'drop'];
export const RUN_COMMANDS = ['continue', 'write_report'] as const; // the two that make the worker take the session

export interface CommandRow {
  id: number;
  kind: string; // lead_choice | continue | write_report
  args: Record<string, unknown>;
  actor: string;
  createdAt: string;
  appliedAt: string | null;
  error: string | null;
}

// The choice for each lead: the newest `lead_choice` command for it wins (changing your mind is a new command, nothing is deleted).
export function currentChoices(commands: CommandRow[]): Map<string, LeadChoice> {
  const out = new Map<string, LeadChoice>();
  for (const c of [...commands].sort((a, b) => a.id - b.id)) {
    if (c.kind !== 'lead_choice') continue;
    const { lead, choice } = c.args as { lead?: unknown; choice?: unknown };
    if (typeof lead === 'string' && LEAD_CHOICES.includes(choice as LeadChoice)) out.set(lead, choice as LeadChoice);
  }
  return out;
}

// The leads still to decide: those the last round raised. The ones of earlier rounds were decided before it started.
export const openLeads = (leads: Lead[], round: number) => leads.filter((l) => l.round === round);

// What the next round starts from: the newest of continue / write_report not yet applied, and the choices for the open leads. Null when the person
// has not asked for either (a session that is only waiting, or a run that is carrying on after a crash).
export function toChoices(commands: CommandRow[], leads: Lead[], round: number): Choices | null {
  const pending = commands.filter((c) => c.appliedAt === null);
  const ask = [...pending].reverse().find((c) => (RUN_COMMANDS as readonly string[]).includes(c.kind));
  if (!ask) return null;
  const chosen = currentChoices(commands);
  const out: Choices = { action: ask.kind === 'write_report' ? 'report' : 'continue', follow: [], drop: [], agent: [] };
  for (const l of openLeads(leads, round)) {
    const c = chosen.get(l.id) ?? 'follow'; // a lead nobody touched is followed
    out[c].push(l.id);
  }
  return out;
}
