import { Router } from 'express';
import db, { awardXP, logActivity } from '../db/database.js';
import { enqueueJob } from '../ai/jobs.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.get('/', (req, res) => {
  const status = req.query.status;
  let query = 'SELECT * FROM assignments WHERE user_id = ?';
  const params = [req.userId];
  if (status) { query += ' AND status = ?'; params.push(status); }
  query += ' ORDER BY due_date ASC';
  const assignments = db.prepare(query).all(...params);
  res.json(assignments);
});

router.get('/:id', (req, res) => {
  const a = db.prepare('SELECT * FROM assignments WHERE id = ? AND user_id = ?').get(req.params.id, req.userId);
  if (!a) return res.status(404).json({ error: true, message: 'Assignment not found' });
  res.json(a);
});

router.post('/', (req, res) => {
  const { title, course, priority, estimated_minutes, due_date, kind, description, tasks, steps } = req.body;
  if (!title || !course) return res.status(400).json({ error: true, message: 'title and course required' });
  const id = `a-${Date.now()}-${Math.random().toString(36).slice(2,5)}`;
  // steps_json is what makes an assignment interactive (Phase 1). A null value
  // keeps the legacy essay behaviour, so old assignments and manual creates that
  // omit steps still work.
  const stepsJson = Array.isArray(steps) && steps.length ? JSON.stringify(steps) : null;
  db.prepare('INSERT INTO assignments (id, user_id, title, course, priority, estimated_minutes, due_date, kind, description, tasks, steps_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, req.userId, title, course, priority || 'med', estimated_minutes || 60, due_date || null,
      kind || 'homework', description || null, JSON.stringify(Array.isArray(tasks) ? tasks : []), stepsJson);
  res.json({ ok: true, assignment: db.prepare('SELECT * FROM assignments WHERE id = ?').get(id) });
});

router.patch('/:id', (req, res) => {
  // Grades come from grading, never from the client: this endpoint used to
  // accept { status: 'graded', grade } and pay 50 XP on every call.
  const { title, status, progress, priority, due_date } = req.body || {};
  if (status === 'graded' || req.body?.grade !== undefined) {
    return res.status(400).json({ error: true, message: 'Grades are set by submitting the assignment, not by editing it.' });
  }
  const fields = []; const vals = [];
  if (title !== undefined)   { fields.push('title = ?');     vals.push(title); }
  if (status !== undefined)  { fields.push('status = ?');    vals.push(status); }
  if (progress !== undefined){ fields.push('progress = ?');  vals.push(progress); }
  if (priority !== undefined){ fields.push('priority = ?');  vals.push(priority); }
  if (due_date !== undefined){ fields.push('due_date = ?');  vals.push(due_date); }
  if (fields.length === 0) return res.status(400).json({ error: true, message: 'No fields to update' });
  fields.push('updated_at = CURRENT_TIMESTAMP');
  vals.push(req.params.id, req.userId);
  db.prepare(`UPDATE assignments SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`).run(...vals);
  res.json({ ok: true, assignment: db.prepare('SELECT * FROM assignments WHERE id = ?').get(req.params.id) });
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM assignments WHERE id = ? AND user_id = ?').run(req.params.id, req.userId);
  res.json({ ok: true });
});

// ── Assignment submissions + LLM grading (§3.5) ──────────────────────────────

// Pending submissions reserve a slot. A grading-service failure releases it for retry.
const recordSubmission = db.transaction((assignment, body, answers = null) => {
  if (assignment.max_attempts != null) {
    const { used } = db.prepare(`SELECT COUNT(*) AS used FROM assignment_submissions
      WHERE assignment_id = ? AND user_id = ?
        AND (grade IS NOT NULL OR COALESCE(feedback_md, '') NOT LIKE '**Not graded yet.**%')`)
      .get(assignment.id, assignment.user_id);
    if (used >= assignment.max_attempts) {
      return { error: true, code: 'NO_ATTEMPTS_LEFT', attemptsUsed: used, maxAttempts: assignment.max_attempts,
        message: `You have used all ${assignment.max_attempts} attempts for this assignment.` };
    }
  }
  const id = `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  db.prepare('INSERT INTO assignment_submissions (id, assignment_id, user_id, body_md, answers_json) VALUES (?, ?, ?, ?, ?)')
    .run(id, assignment.id, assignment.user_id, body, answers);
  return { id };
});

router.post('/:id/submit', requireAuth, (req, res) => {
  const { body_md } = req.body;
  if (!body_md) return res.status(400).json({ error: true, message: 'body_md required' });
  const a = db.prepare('SELECT * FROM assignments WHERE id = ? AND user_id = ?').get(req.params.id, req.userId);
  if (!a) return res.status(404).json({ error: true, message: 'Assignment not found' });
  const receipt = recordSubmission(a, body_md);
  if (receipt.error) return res.status(409).json(receipt);
  const { id } = receipt;
  // Enqueue grading job
  db.prepare("UPDATE assignments SET status = 'submitted' WHERE id = ? AND user_id = ?").run(req.params.id, req.userId);
  try { enqueueJob(req.userId, 'grade-assignment', { submissionId: id }); } catch {}
  // XP comes with a passing grade, once, not with every submission.
  logActivity(req.userId, { kind: 'assignment', text: `Submitted assignment: "${a.title}"`, sub: a.course, xp: 0, agent: 'AS' });
  res.json({ ok: true, submission: db.prepare('SELECT * FROM assignment_submissions WHERE id = ?').get(id) });
});

router.get('/:id/submission', requireAuth, (req, res) => {
  const sub = db.prepare('SELECT * FROM assignment_submissions WHERE assignment_id = ? AND user_id = ? ORDER BY submitted_at DESC, rowid DESC LIMIT 1').get(req.params.id, req.userId);
  if (!sub) return res.json({ status: 'none' });
  const failed = sub.grade == null && /^\*\*Not graded yet\.\*\*/.test(sub.feedback_md || '');
  let rubric = [];
  try { rubric = JSON.parse(sub.rubric_json || '[]'); } catch {}
  res.json({ status: sub.grade != null ? 'graded' : failed ? 'failed' : 'pending', submission: { ...sub, rubric } });
});

// ── Interactive step submissions (Phase 1) ───────────────────────────────────
// The learner's per-step answers are stored as JSON and graded by the composed
// step grader (MCQ + code auto-graded, short answers via the Assessment agent).
router.post('/:id/submit-steps', requireAuth, (req, res) => {
  const answers = req.body?.answers;
  if (!answers || typeof answers !== 'object') return res.status(400).json({ error: true, message: 'answers required' });
  const a = db.prepare('SELECT * FROM assignments WHERE id = ? AND user_id = ?').get(req.params.id, req.userId);
  if (!a) return res.status(404).json({ error: true, message: 'Assignment not found' });

  // A human-readable transcript keeps body_md (NOT NULL) meaningful for the feed.
  let steps = []; try { steps = JSON.parse(a.steps_json || '[]'); } catch {}
  const transcript = steps.map((s, i) => {
    const ans = answers[s.id] || {};
    const given = s.type === 'mcq' ? `Selected option #${(ans.selected_idx ?? -1) + 1}`
      : s.type === 'code' ? `\n\n\`\`\`${s.language || ''}\n${ans.code || ''}\n\`\`\``
      : (ans.text || '(blank)');
    return `### ${i + 1}. ${String(s.prompt || '').split('\n')[0]}\n${given}`;
  }).join('\n\n');

  const receipt = recordSubmission(a, transcript || '(submitted)', JSON.stringify(answers));
  if (receipt.error) return res.status(409).json(receipt);
  const { id } = receipt;
  try { enqueueJob(req.userId, 'grade-assignment-steps', { submissionId: id }); } catch {}
  db.prepare("UPDATE assignments SET status = 'submitted' WHERE id = ? AND user_id = ?").run(req.params.id, req.userId);
  res.json({ ok: true, submission: db.prepare('SELECT id, submitted_at FROM assignment_submissions WHERE id = ?').get(id) });
});

export default router;
