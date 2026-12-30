// What each address of /research does: it checks the input, calls the store and checks the answer against its schema.
// The addresses themselves are in routes.ts.
import type { Request, Response } from 'express';
import { z } from 'zod';
import { RESEARCH } from '../../analyze/config';
import {
  ResearchList,
  Research,
  ResearchCommandBody,
  ResearchCreated,
  ResearchMode,
  ResearchCheckBody,
  ResearchLeadBody,
  ResearchQuestionAsked,
  ResearchQuestionBody,
  ResearchReportBody,
  ResearchReportSaved,
  ResearchSearchBody,
  ResearchRefsBody,
  ResearchStarBody,
  ResearchSearchResult,
  ResearchCheckDecision,
} from './schemas';
import type { Me } from '../auth/access';

import { badRequest as bad } from '../lib/http';
import type { Asker, ReportResult, ResearchStore } from './store';

const Body = z.strictObject({
  mode: ResearchMode.default('auto'),
  question: z.string().trim().min(RESEARCH.minChars).max(RESEARCH.maxChars),
  days: z.number().int().min(1).max(RESEARCH.maxDays).default(RESEARCH.defaultDays),
  document: z.string().trim().max(RESEARCH.draftMaxChars).optional(), // the person's own text to start from
});

// The person asking. The login can be off in development: then the one person is whoever the API says (api/auth/mode.ts), never nobody.
const asker = (res: Response): Asker => {
  const me = res.locals.me as Me | null | undefined;
  return { email: me?.email ?? 'unknown', name: me?.name ?? me?.email ?? 'unknown', admin: me?.role === 'admin' };
};

export function researchController(store: ResearchStore) {
  const answer = (res: Response, id: number, r: string) => {
    if (r === 'unknown' || r === 'no_check')
      return void res.status(404).json({ error: `no such research run or check` });
    if (r === 'forbidden')
      return void res
        .status(403)
        .json({ error: 'only the person who asked, or an administrator, can steer this session' });
    if (r === 'not_waiting') return void res.status(409).json({ error: `research run ${id} is not waiting for you` });
    if (r === 'bad_lead')
      return void res.status(409).json({ error: 'that lead is not one of the leads still to decide' });
    if (r === 'busy')
      return void res.status(409).json({ error: 'a check is still undecided: use it or discard it first' });
    if (r === 'not_ready') return void res.status(409).json({ error: 'that check has not finished' });
    if (r === 'no_leads')
      return void res
        .status(409)
        .json({ error: 'it found no open point to turn into a lead: give it to the main agent instead' });
    res.status(201).json({ id });
  };

  // What the store said about an edit of the report, as a status.
  const reportAnswer = (res: Response, id: number, r: ReportResult) => {
    if (r === 'unknown') return void res.status(404).json({ error: `no research run ${id}` });
    if (r === 'forbidden')
      return void res
        .status(403)
        .json({ error: 'only the person who asked, or an administrator, can edit this report' });
    if (r === 'not_done')
      return void res.status(409).json({ error: `research run ${id} has no finished report to edit` });
    if (r === 'unchanged') return void res.status(409).json({ error: 'the text is the same as the saved report' });
    if (r === 'no_original')
      return void res.status(409).json({ error: 'this report has not been edited: there is nothing to restore' });
    if (r === 'busy')
      return void res.status(409).json({ error: 'the report changed at the same moment: reload it and try again' });
    res.json(ResearchReportSaved.parse({ id, ...r }));
  };

  return {
    list: async (_req: Request, res: Response) => {
      res.json(ResearchList.parse({ runs: await store.list(50) }));
    },
    get: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      const found = await store.get(id, asker(res));
      if (!found) return void res.status(404).json({ error: `no research run ${id}` });
      res.json(Research.parse(found));
    },
    command: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      const body = ResearchCommandBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const r = await store.command(id, asker(res), body.data);
      if (r === 'unknown') return void res.status(404).json({ error: `no research run ${id}` });
      if (r === 'forbidden')
        return void res
          .status(403)
          .json({ error: 'only the person who asked, or an administrator, can steer this session' });
      if (r === 'not_waiting') return void res.status(409).json({ error: `research run ${id} is not waiting for you` });
      if (r === 'bad_lead')
        return void res.status(409).json({ error: 'that lead is not one of the leads still to decide' });
      if (r === 'cannot_continue')
        return void res.status(409).json({ error: 'no round is left (rounds or money): write the report' });
      res.status(201).json({ id, accepted: body.data.kind });
    },
    addLead: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      const body = ResearchLeadBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const r = await store.addLead(id, asker(res), body.data);
      if (r === 'busy')
        return void res.status(409).json({ error: 'the session changed at the same moment: try again' });
      answer(res, id, r);
    },
    star: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      const body = ResearchStarBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const r = await store.star(id, asker(res), body.data.key, body.data.starred);
      if (r === 'busy')
        return void res.status(409).json({ error: 'the session changed at the same moment: try again' });
      if (r === 'bad_ref') return void res.status(409).json({ error: 'the session has no such source' });
      answer(res, id, r);
    },
    addItems: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      const body = ResearchRefsBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const r = await store.addItems(id, asker(res), body.data.refs);
      if (r === 'busy')
        return void res.status(409).json({ error: 'the session changed at the same moment: try again' });
      if (r === 'bad_ref')
        return void res
          .status(409)
          .json({ error: 'one of those results is not from your latest search: search again' });
      answer(res, id, r);
    },
    addLeadItems: async (req: Request<{ id: string; lead: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      const body = ResearchRefsBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const r = await store.addLeadItems(id, asker(res), req.params.lead!, body.data.refs);
      if (r === 'busy')
        return void res.status(409).json({ error: 'the session changed at the same moment: try again' });
      if (r === 'bad_ref')
        return void res
          .status(409)
          .json({ error: 'one of those results is not from your latest search: search again' });
      answer(res, id, r);
    },
    search: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      const body = ResearchSearchBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const r = await store.search(id, asker(res), body.data);
      if (typeof r === 'string') return answer(res, id, r);
      res.json(ResearchSearchResult.parse(r));
    },
    check: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      const body = ResearchCheckBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      answer(
        res,
        id,
        await store.check(id, asker(res), 'lead' in body.data ? body.data.lead : { question: body.data.question }),
      );
    },
    decideCheck: async (req: Request<{ id: string; check: string }>, res: Response) => {
      const id = Number(req.params.id);
      const checkId = Number(req.params.check);
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(checkId) || checkId <= 0)
        return bad(res, 'bad id');
      const body = ResearchCheckDecision.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      answer(res, id, await store.decide(id, asker(res), checkId, body.data.decision, body.data.as));
    },
    create: async (req: Request, res: Response) => {
      const body = Body.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const made = await store.create(
        body.data.question,
        body.data.days,
        body.data.mode,
        asker(res),
        body.data.document || undefined,
      );
      if (!made)
        return void res
          .status(429)
          .json({ error: `${RESEARCH.maxActive} runs are already waiting or working; try again when one is done` });
      res.status(201).json(ResearchCreated.parse(made));
    },
    editReport: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      const body = ResearchReportBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      reportAnswer(res, id, await store.editReport(id, asker(res), body.data.text));
    },
    restoreReport: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      reportAnswer(res, id, await store.restoreReport(id, asker(res)));
    },
    askQuestion: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      const body = ResearchQuestionBody.safeParse(req.body);
      if (!body.success) return bad(res, z.prettifyError(body.error));
      const r = await store.askQuestion(id, asker(res), body.data.question);
      if (r === 'unknown') return void res.status(404).json({ error: `no research run ${id}` });
      if (r === 'forbidden')
        return void res
          .status(403)
          .json({ error: 'only the person who asked, or an administrator, can ask questions of this run' });
      if (r === 'not_askable')
        return void res.status(409).json({
          error: `research run ${id} has no report yet and is not waiting for you: there is nothing to answer from`,
        });
      if (r === 'too_many')
        return void res.status(409).json({
          error: `${RESEARCH.answerMaxQuestions} questions were asked of this run already: start a new research`,
        });
      if (r === 'busy') return void res.status(409).json({ error: 'the last question has not been answered yet' });
      res.status(201).json(ResearchQuestionAsked.parse({ id, questionId: r.questionId }));
    },
    useAnswer: async (req: Request<{ id: string; question: string }>, res: Response) => {
      const id = Number(req.params.id);
      const questionId = Number(req.params.question);
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(questionId) || questionId <= 0)
        return bad(res, 'bad id');
      const r = await store.useAnswer(id, asker(res), questionId);
      if (r === 'no_question')
        return void res.status(404).json({ error: `research run ${id} has no question ${questionId}` });
      if (r === 'not_ready') return void res.status(409).json({ error: 'that question has no answer to use' });
      if (r === 'busy')
        return void res.status(409).json({ error: 'the session changed at the same moment: try again' });
      answer(res, id, r);
    },
    cancel: async (req: Request<{ id: string }>, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return bad(res, `bad research id "${req.params.id}"`);
      const r = await store.cancel(id);
      if (r === 'unknown') return void res.status(404).json({ error: `no research run ${id}` });
      if (r === 'finished') return void res.status(409).json({ error: `research run ${id} is already finished` });
      res.json({ id, status: 'cancelled' });
    },
  };
}
