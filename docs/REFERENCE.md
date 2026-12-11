# Course generation and architecture

[Back to the README](../README.md)

## 🚀 The Vision

LearnOS is an **AI-native university platform** where:

| Traditional Platforms | LearnOS |
|---|---|
| Pre-recorded lectures, the same for everyone | Courses written for your goal and level, on any subject |
| Questions go to a forum, answered days later | A tutor beside every lesson that has read it |
| Content nobody checks after it ships | Every lesson reviewed, every example run, every quiz answer checked, before you see it |
| Locked to one vendor | Your Claude plan, or any model on OpenRouter |
| Your progress lives on their servers | Everything stays on your machine |

Read the full [VISION.md](../VISION.md) for where this is headed.

### 🤖 Agentic Architecture

LearnOS isn't "a platform with an AI chatbot." It's a **system of specialized AI agents** that collaborate to deliver a complete university experience. Every agent is a real module under [`ai/agents/`](../ai/agents):

| Agent | Role |
|---|---|
| 🗺️ **Curriculum Agent** | Designs personalized learning roadmaps from your goals |
| ✍️ **Course writer** | Writes each lesson in order, told what came before, and revises it against review and code runs |
| 🔎 **Reviewer** | Reads every lesson like a subject expert and answers every quiz question without the key |
| 🧑‍🏫 **Tutor** | Sits beside the lesson you are reading, knows it and what you got wrong |
| 📝 **Assessment Agent** | Writes quizzes, labs and graded work from the lessons, and grades submissions against rubrics |
| 🔍 **Research Agent** | Pulls in supporting resources from the open web |
| 📊 **Analytics Agent** | Tracks learning patterns and surfaces habit insights |
| 🎯 **Profiling Agent** | Models your level, style, and goals during onboarding |

All agents run through a single LLM layer ([`ai/llm.js`](../ai/llm.js)) with two providers: your **Claude plan through Claude Code** ([`ai/providers/claudeCode.js`](../ai/providers/claudeCode.js), no API key required) or **[OpenRouter](https://openrouter.ai)**, where one key unlocks every major model. Models are routed per agent, so you can, for example, write with a fast model and review with a strong one. Every call is metered. Claude Code uses your plan allowance. If you enable usage credits with Anthropic, additional calls after a plan limit can incur charges. [Claude usage credits](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans)


## 🔬 How a course is made

A course is not one big prompt. [`ai/agents/courseBuilder.js`](../ai/agents/courseBuilder.js) runs a pipeline where every step is checked by something other than the model that wrote it:

1. **Plan.** The syllabus assigns every lesson its objectives and the concepts it introduces, each concept exactly once across the course, plus one notation and one running example the course keeps extending.
2. **Write, in order.** Each lesson is written alone and told what earlier lessons covered and how the previous one ended, so lessons build instead of repeating.
3. **Run the code.** Every Python and JavaScript example is executed, notebook style. Failures go back to the writer with the real traceback.
4. **Review.** A reviewer agent reads each lesson like a subject expert (accuracy, notation, skipped steps, filler) and the lesson is revised against its findings.
5. **Assess what was taught.** Quizzes, labs and graded work are written from the finished lessons. An independent examiner answers every quiz question without the key, and disputed questions are dropped. Lab tests take their expected values from running the reference solution, and a lab whose starter already passes is rejected.
6. **Cite what exists.** Further reading is checked to load and to be what it claims to be.

Each build stores a report of revisions, review findings and code runs. A build that leaves modules empty says so, and **Finish building** completes them with the same pipeline.


<a id="-architecture"></a>

## 🏛️ Architecture

Single Node service: Express serves both the REST API and the built React SPA.

```
LearnOS/
├── server.js             # Express 5 entry point, API + static SPA
├── routes/               # REST endpoints (courses, roadmaps, sessions, …)
├── middleware/           # local-user resolver, logger, url-safety (SSRF guard)
├── db/                   # node:sqlite (sqlite.js), schema.sql, database.js
├── ai/
│   ├── llm.js            # provider-agnostic LLM layer (Claude) + metering
│   ├── jobs.js           # async AI job runner
│   ├── schemas.js        # structured-output schemas
│   └── agents/           # curriculum, assessment, research, analytics, profiling
├── src/                  # React 18 frontend (Vite)
│   ├── screens/          # Landing, Auth, Dashboard, Courses, Roadmap, Session, …
│   └── ...
├── uploads/              # user uploads (avatars, etc.)
├── tests/                # Vitest suite
└── docs/                 # architecture, specs, status
```

Frontend talks to the backend via a `/api` proxy in dev ([`vite.config.js`](../vite.config.js)) and same-origin in production.
