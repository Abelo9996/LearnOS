import { afterAll, expect, it } from 'vitest';

process.env.LEARNOS_DB = ':memory:';
const { default: db } = await import('../db/database.js');
afterAll(() => db.close());

it('records and retrieves a module quiz attempt on first startup', () => {
  db.prepare(`INSERT INTO quiz_attempts
    (id, user_id, module_id, lesson_id, course_slug, total, correct, score, mode, attempt_no, passed)
    VALUES ('attempt', 'learner', 'addition', 'lesson', 'arithmetic', 2, 2, 100, 'graded', 1, 1)`).run();

  const result = db.prepare('SELECT score, attempt_no, passed FROM quiz_attempts WHERE user_id = ? AND module_id = ? AND mode = ?')
    .get('learner', 'addition', 'graded');
  expect(result).toEqual({ score: 100, attempt_no: 1, passed: 1 });
});
