"""Forecast yes/no questions with Metaculus's template bot (forecasting-tools), several times each.

It reads one JSON document on standard input and prints one line that starts with RESULT, followed by JSON:

  in   {"version": 1, "model": "openrouter/openai/gpt-6-sol", "parser": "openrouter/deepseek/deepseek-v4-flash", "researcher": "openrouter/perplexity/sonar-pro", "runs": 5, "parallel": 4,
        "questions": [{"id": 12, "title": "...", "resolution": "...", "deadline": "2027-01-31", "monitor": "...", "web": "..."}]}
  out  {"forecasts": [{"id": 12, "probability": 23, "low": 10, "high": 50, "runs": [{"probability": 20, "rationale": "..."}],
        "research": "", "costUsd": 0.04, "errors": []}]}

The versions differ only in what the bot reads before it forecasts; the forecasting prompt is the template's own, unchanged:
  1  nothing: the model alone
  2  the monitor: a report from the monitor's own data. It is written outside this program and comes with the question ("monitor")
  3  the web: the template's own research step, one report per question from a model that searches the web ("researcher"). It is asked
     with the question's title and rule
  4  both: the monitor's report, then the web report. A question may bring the web report that version 3 read ("web"); without it the
     report is written here, as in version 3
Every run of a question reads the same reports.

A question is given as its title, its resolution rule and its deadline. Its background is left out on purpose: it was written with the
monitor's data and the web, and would hand both to the versions that are meant to go without them.

The probability is the median of the runs, and low and high are the smallest and the largest, all in percent.
"""

import asyncio
import json
import logging
import statistics
import sys
from datetime import datetime, timezone

from forecasting_tools import BinaryQuestion, GeneralLlm, MetaculusQuestion, ReasonedPrediction, TemplateBot

VERSIONS = {1: "no sources", 2: "monitor only", 3: "web only", 4: "monitor and web"}


class VersionBot(TemplateBot):
    """The template bot, with the reading step chosen by version and every run kept."""

    def __init__(self, version: int, parallel: int, **kwargs):
        super().__init__(**kwargs)
        self.version = version
        self.gate = asyncio.Semaphore(parallel)  # the bot sends every run of every question at once; this holds them to a few
        self.runs: dict[int, list[dict]] = {}
        self.research: dict[int, str] = {}
        self.given: dict[int, dict] = {}  # by question: the reports that came with it ("monitor", "web")

    async def run_research(self, question: MetaculusQuestion) -> str:
        given = self.given.get(question.id_of_question, {})
        monitor = given.get("monitor", "")
        web = given.get("web", "")
        if self.version in (3, 4) and not web:
            async with self.gate:
                web = await super().run_research(question)  # the template's research prompt, sent to the "researcher" model
        if self.version == 1:
            found = ""
        elif self.version == 2:
            found = monitor
        elif self.version == 3:
            found = web
        else:
            found = f"FROM THE MONITOR'S OWN COLLECTION OF NEWS AND POSTS\n\n{monitor}\n\nFROM A WEB SEARCH\n\n{web}"
        self.research[question.id_of_question] = found
        return found

    async def _run_forecast_on_binary(self, question: BinaryQuestion, research: str) -> ReasonedPrediction[float]:
        async with self.gate:
            out = await super()._run_forecast_on_binary(question, research)
        self.runs.setdefault(question.id_of_question, []).append(
            {"probability": round(out.prediction_value * 100, 1), "rationale": out.reasoning}
        )
        return out


def as_question(q: dict) -> BinaryQuestion:
    deadline = datetime.fromisoformat(q["deadline"]).replace(hour=23, minute=59, tzinfo=timezone.utc)
    return BinaryQuestion(
        question_text=q["title"],
        id_of_question=q["id"],
        page_url=f"question {q['id']}",  # only used in the bot's log lines
        resolution_criteria=q["resolution"],
        background_info="",
        fine_print="",
        close_time=deadline,
        scheduled_resolution_time=deadline,
    )


async def main() -> None:
    ask = json.load(sys.stdin)
    version = int(ask["version"])
    if version not in VERSIONS:
        sys.exit(f"version {version} is not written yet: {sorted(VERSIONS)}")
    bot = VersionBot(
        version,
        int(ask.get("parallel", 4)),
        research_reports_per_question=1,
        predictions_per_research_report=int(ask.get("runs", 5)),
        publish_reports_to_metaculus=False,
        skip_previously_forecasted_questions=False,
        enable_summarize_research=False,
        llms={
            "default": GeneralLlm(model=ask["model"], temperature=None, timeout=300),
            "parser": GeneralLlm(model=ask["parser"], temperature=None, timeout=120),
            "summarizer": GeneralLlm(model=ask["parser"], temperature=None, timeout=120),
            "researcher": GeneralLlm(model=ask["researcher"], temperature=None, timeout=300) if version in (3, 4) else None,
        },
    )
    for q in ask["questions"]:
        if version in (2, 4) and not q.get("monitor"):
            sys.exit(f"version {version} needs the monitor's report of question {q['id']}")
        bot.given[q["id"]] = {"monitor": q.get("monitor", ""), "web": q.get("web", "")}
    questions = [as_question(q) for q in ask["questions"]]
    reports = await bot.forecast_questions(questions, return_exceptions=True)
    forecasts = []
    for q, report in zip(ask["questions"], reports):
        runs = bot.runs.get(q["id"], [])
        values = [r["probability"] for r in runs]
        failed = isinstance(report, BaseException)
        forecasts.append(
            {
                "id": q["id"],
                "probability": statistics.median(values) if values else None,
                "low": min(values) if values else None,
                "high": max(values) if values else None,
                "runs": runs,
                "research": bot.research.get(q["id"], ""),
                "costUsd": None if failed else report.price_estimate,
                "errors": [repr(report)] if failed else [str(e) for e in report.errors],
            }
        )
    print("RESULT " + json.dumps({"version": version, "model": ask["model"], "forecasts": forecasts}))


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING, stream=sys.stderr)
    asyncio.run(main())
