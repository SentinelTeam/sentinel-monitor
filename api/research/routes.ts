// Research runs: an analyst asks a question that needs several searches and gets a sourced report (analyze/research/ does the work).
//   POST   /research        { question, days?, mode?, document? }   queue a run (`document`: the person's own text to start from) (it has no money limit: only the rounds and the searches per round); the research worker takes it within seconds
//   GET    /research        the runs made, newest first
//   GET    /research/:id    one run: its status and trace (growing while it works), and the report when done
//   POST   /research/:id/commands  a person steering a supervised session: { kind: 'lead_choice', lead, choice } | { kind: 'continue', reply? } | { kind: 'write_report' } | { kind: 'draft', text }
//   POST   /research/:id/leads     a person adding a lead by hand: { text, matters?, howToCheck? }
//   POST   /research/:id/stars     star or unstar a source of the evidence: { key, starred }
//   POST   /research/:id/items     bring results of the latest search by hand into the evidence: { refs }
//   POST   /research/:id/leads/:lead/items  attach to a lead results of that search, or evidence by key: { refs }
//   POST   /research/:id/checks   a search while the session waits, for a lead { lead } or an agent sent to find something out { question }; /checks/:check { decision, as? } uses or discards it
//   POST   /research/:id/searches  a search by hand over our items or the discussions: { query, source, mode?, days? }
//   PUT    /research/:id/report         a person's edit of a finished report: { text }; the citations are checked again; the model's text is kept
//   POST   /research/:id/report/restore put the model's text back
//   POST   /research/:id/questions  a question about the run, answered from what it holds (no new search): { question }; the worker answers it
//   POST   /research/:id/questions/:question/use  give that answer to the main agent of a session that waits: the next round, or the report, takes it into account
//   DELETE /research/:id    cancel it (the worker stops at its next step; what was spent stays spent)
// Who may do this is decided before a request gets here (api/auth/access.ts): analysts and administrators.
import express, { Router } from 'express';
import { badRequest as bad } from '../lib/http';
import type { ResearchStore } from './store';
import { researchController } from './controller';

export function researchRouter(store: ResearchStore): Router {
  const c = researchController(store);
  const router = Router();
  router.use(express.json({ limit: '128kb' })); // a report is up to about 6 KB; a pasted document up to RESEARCH.draftMaxChars characters
  router.get('/', c.list);
  router.get('/:id', c.get);
  router.post('/:id/commands', c.command);
  router.post('/:id/leads', c.addLead);
  router.post('/:id/stars', c.star);
  router.post('/:id/items', c.addItems);
  router.post('/:id/leads/:lead/items', c.addLeadItems);
  router.post('/:id/searches', c.search);
  router.post('/:id/checks', c.check);
  router.post('/:id/checks/:check', c.decideCheck);
  router.post('/', c.create);
  router.put('/:id/report', c.editReport);
  router.post('/:id/report/restore', c.restoreReport);
  router.post('/:id/questions', c.askQuestion);
  router.post('/:id/questions/:question/use', c.useAnswer);
  router.delete('/:id', c.cancel);
  // A body that is not JSON: say so, instead of the default HTML page.
  router.use(((err, _req, res, next) => {
    if (err && typeof err === 'object' && 'type' in err && String(err.type).startsWith('entity.'))
      return bad(res, 'the body must be JSON, up to 128 KB');
    next(err);
  }) as express.ErrorRequestHandler);
  return router;
}
