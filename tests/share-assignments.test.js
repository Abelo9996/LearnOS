import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import express from 'express';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import MarkdownText from '../src/components/Markdown.jsx';
import { once } from 'node:events';

vi.mock('../ai/llm.js', () => ({ complete: vi.fn() }));
process.env.LEARNOS_DB = ':memory:';
process.env.LEARNOS_LOCAL_USER = 'learner';
const { default: db } = await import('../db/database.js');
const { default: courses } = await import('../routes/courses.js');
const { default: share } = await import('../routes/share.js');
const { default: assignments } = await import('../routes/assignments.js');
const { requireAuth } = await import('../middleware/auth.js');
const { complete } = await import('../ai/llm.js');
const { persistCourse } = await import('../ai/agents/course.js');
await import('../ai/agents/assessment.js');

let server, base;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/share', share);
  app.use('/courses', courses);
  app.use('/assignments', requireAuth, assignments);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port;
});
afterAll(async () => {
  await new Promise(resolve => server.close(resolve));
  db.close();
});

const post = (path, body) => fetch(base + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

it('shares a capstone rubric, accepts fresh work and records progress on the imported lesson', async () => {
  const tasks = ['Plot both samples.'];
  const rubric = [{ criterion: 'Labels', weight: 1, excellent: 'Axes have units.' }];
  db.exec(`
    INSERT INTO courses (slug, title, author) VALUES ('stats', 'Statistics', 'Author');
    INSERT INTO course_modules (id, course_slug, title) VALUES ('cap', 'stats', 'Capstone');
    INSERT INTO module_lessons (id, module_id, title, kind, is_graded) VALUES ('lesson', 'cap', 'Compare samples', 'project', 1);
  `);
  db.prepare(`INSERT INTO assignments (id, user_id, course, title, kind, description, tasks, rubric_json,
    pass_threshold, max_attempts, estimated_minutes, status, grade, progress, due_date)
    VALUES ('as-cap', 'learner', 'Statistics', 'Compare samples', 'project', 'Label each axis.', ?, ?,
            0.9, 2, 75, 'graded', 91, 1, '2040-01-02')`).run(JSON.stringify(tasks), JSON.stringify(rubric));
  db.exec(`INSERT INTO assignment_submissions (id, assignment_id, user_id, body_md)
    VALUES ('previous', 'as-cap', 'learner', 'Personal submission')`);

  db.exec(`INSERT INTO quiz_items (id, module_id, course_slug, question, choices_json, answer_idx, verification_status)
    VALUES ('question', 'cap', 'stats', 'Which axis is horizontal?', '["x","y"]', 0, 'confirmed')`);
  const exported = await fetch(base + '/share/course/stats');
  expect(exported.status).toBe(200);
  const bundle = await exported.json();
  const imported = await post('/share/import', bundle);
  expect(imported.status).toBe(200);
  const { slug } = await imported.json();
  expect(db.prepare('SELECT verification_status FROM quiz_items WHERE course_slug = ?').get(slug).verification_status)
    .toBe('unverified');
  const path = '/assignments/as-cm-' + slug + '-0';
  const response = await fetch(base + path);
  expect(response.status).toBe(200);
  const assignment = await response.json();
  expect(assignment).toMatchObject({ title: 'Compare samples', course: 'Statistics', kind: 'project',
    description: 'Label each axis.', pass_threshold: 0.9, max_attempts: 2, estimated_minutes: 75,
    status: 'todo', grade: null, progress: 0, due_date: null });
  expect(JSON.parse(assignment.tasks)).toEqual(tasks);
  expect(JSON.parse(assignment.rubric_json)).toEqual(rubric);
  expect(bundle.modules[0].assignment).toEqual({ title: assignment.title, kind: 'project',
    description: assignment.description, tasks, rubric, pass_threshold: 0.9, max_attempts: 2, estimated_minutes: 75 });
  expect(JSON.stringify(bundle)).not.toContain('Personal submission');
  expect(await (await fetch(base + path + '/submission')).json()).toEqual({ status: 'none' });

  complete.mockResolvedValueOnce({ json: { per_criterion: [{ criterion: 'Labels', score: 95, why: 'Both axes have units.' }] } });
  const submitted = await post(path + '/submit', { body_md: 'Here are my labeled plots.' });
  expect(submitted.status).toBe(200);
  await vi.waitFor(async () => {
    const result = await (await fetch(base + path + '/submission')).json();
    expect(result.status).toBe('graded');
    expect(result.submission.grade).toBe(95);
  });
  expect(complete.mock.calls[0][0].messages).toContain(rubric[0].excellent);
  expect(db.prepare('SELECT lesson_id FROM enrollment_progress WHERE course_slug = ?').get(slug).lesson_id)
    .toBe('ml-cm-' + slug + '-0-0');
});

it('recovers graded instructions from old bundles and leaves reading-only modules alone', async () => {
  const legacy = { bundleVersion: 1, course: { title: 'Old course' }, modules: [
    { title: 'Writing', lessons: [{ title: 'Draft', kind: 'graded_quiz', body_md: 'Write an abstract.',
      is_graded: 1, estimated_minutes: 25, pass_threshold: 0.7, max_attempts: 4 }] },
    { title: 'Background', lessons: [{ title: 'Read me', kind: 'reading' }] },
  ] };
  const response = await post('/share/import', legacy);
  expect(response.status).toBe(200);
  const { slug } = await response.json();
  const assignment = await fetch(base + '/assignments/as-cm-' + slug + '-0');
  expect(assignment.status).toBe(200);
  expect(await assignment.json()).toMatchObject({ title: 'Draft', description: 'Write an abstract.',
    estimated_minutes: 25, pass_threshold: 0.7, max_attempts: 4, grade: null });
  expect((await fetch(base + '/assignments/as-cm-' + slug + '-1')).status).toBe(404);
});

it('rejects a malformed assignment before creating a partial course', async () => {
  const response = await post('/share/import', { bundleVersion: 1, course: { title: 'Incomplete' }, modules: [
    { title: 'Module', lessons: [{ title: 'Lesson' }], assignment: { title: 'Draft', tasks: 'Write an abstract.' } },
  ] });
  expect(response.status).toBe(400);
  expect((await response.json()).message).toBe('Invalid assignment definition');
  expect(db.prepare("SELECT slug FROM courses WHERE title = 'Incomplete'").get()).toBeUndefined();
});

it('exports the level chosen for a generated course', async () => {
  const course = await persistCourse('learner', {
    title: 'Fixture arithmetic', modules: [{ title: 'Addition', resources: [] }],
  }, 'beginner');
  const response = await fetch(base + '/share/course/' + course.slug);
  expect(response.status).toBe(200);
  expect((await response.json()).course.level).toBe('beginner');
});

it('honors the shared submission budget of an imported assignment', async () => {
  const imported = await post('/share/import', { bundleVersion: 1, course: { title: 'Practice graphs' },
    modules: [{ title: 'Charts', lessons: [{ title: 'Plot', kind: 'project' }],
      assignment: { title: 'Plot', kind: 'project', tasks: ['Label both axes.'], max_attempts: 2,
        rubric: [{ criterion: 'Labels', weight: 1, excellent: 'Axes have units.' }] } }] });
  expect(imported.status).toBe(200);
  const id = 'as-cm-' + (await imported.json()).slug + '-0';
  const path = '/assignments/' + id;
  // A grading service error tells the learner to retry; it should not consume a slot.
  db.prepare(`INSERT INTO assignment_submissions (id, assignment_id, user_id, body_md, feedback_md)
    VALUES ('grader-outage', ?, 'learner', 'Earlier answer', '**Not graded yet.** Submit again to retry.')`).run(id);
  complete.mockResolvedValue({ json: { per_criterion: [{ criterion: 'Labels', score: 35, why: 'Units missing.' }] } });
  for (let i = 0; i < 2; i++) {
    const response = await post(path + '/submit', { body_md: 'An unlabeled graph.' });
    expect(response.status).toBe(200);
    const submission = (await response.json()).submission;
    await vi.waitFor(() => expect(db.prepare('SELECT grade FROM assignment_submissions WHERE id = ?').get(submission.id).grade).toBe(35));
  }
  for (const [endpoint, payload] of [['/submit', { body_md: 'One more graph.' }], ['/submit-steps', { answers: {} }]]) {
    const response = await post(path + endpoint, payload);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'NO_ATTEMPTS_LEFT', attemptsUsed: 2, maxAttempts: 2 });
  }
  expect(db.prepare('SELECT COUNT(*) AS n FROM assignment_submissions WHERE assignment_id = ?').get(id).n).toBe(3);
});

it('opens the README sample with its exercise visible and its solution folded', async () => {
  const file = new URL('../examples/typical-trip.learnos.json', import.meta.url);
  const response = await post('/share/import', { bundle: JSON.parse(readFileSync(file, 'utf8')) });
  expect(response.status).toBe(200);
  const { slug, lessons } = await response.json();
  expect(lessons).toBe(1);
  const modules = await fetch(base + '/courses/' + slug + '/modules');
  expect(modules.status).toBe(200);
  const [module] = await modules.json();
  const [lesson] = module.lessons;
  expect(lesson.title).toBe('When one bus is late');
  const html = renderToStaticMarkup(React.createElement(MarkdownText, { text: lesson.body_md }));
  const [exercise, solution] = html.split('<details');
  expect(exercise).toContain('6, 7, 9, 38 minutes');
  expect(solution).toMatch(/^\s*(?:style=|>)/);
  expect(solution).toMatch(/Show (?:<!-- -->)?solution/);
  expect(solution).toContain('8 minutes');
});

it('reads the newest revision when two submissions share a timestamp', async () => {
  db.prepare("INSERT INTO assignments (id, user_id, title, course) VALUES ('tie', 'learner', 'Revise', 'History')").run();
  const submit = db.prepare(`INSERT INTO assignment_submissions
    (id, assignment_id, user_id, body_md, submitted_at, grade) VALUES (?, 'tie', 'learner', ?, '2026-01-01 12:00:00', ?)`);
  submit.run('first-tied', 'draft', 49);
  submit.run('second-tied', 'revision', 82);
  const result = await (await fetch(base + '/assignments/tie/submission')).json();
  expect(result).toMatchObject({status: 'graded', submission: {id: 'second-tied', grade: 82}});
});
