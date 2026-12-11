import React from 'react';
import { I } from '../components/Icons';
import { Card, Btn, ProgressBar, Ring, MiniBars, Tag, Avatar, AgentChip, PageScroll, PageHeader, SectionHead, Toggle, ConfirmModal, SkeletonRows } from '../components/UI';
import { AGENTS } from '../data/data';
import API, { timeAgo, fmtDate, dueLabel } from '../api.js';
import { useToast, useModal } from '../App';
import MarkdownText from '../components/Markdown';
import ModelPicker from '../components/ModelPicker';
import CodeEditor from '../components/CodeEditor.jsx';
import { assignmentGradingFailure } from '../pollAssignmentGrade.js';

const SECT_MARGIN = 16;

// ── helpers ───────────────────────────────────────────────────────────────────

function useApi(fetcher, deps = []) {
  const [data, setData]       = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError]     = React.useState(null);
  const load = React.useCallback(() => {
    setLoading(true);
    setError(null);
    // Surface the error instead of swallowing it, a failed load used to be
    // indistinguishable from a genuinely empty list ("No assignments yet.").
    fetcher().then(d => { setData(d); }).catch(e => { setError(e); }).finally(() => setLoading(false));
  }, deps);  // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { load(); }, [load]);
  return { data, loading, error, reload: load };
}

// Honest error state so a failed load is never rendered as an empty list.
function ErrorBanner({ error, onRetry }) {
  if (!error) return null;
  return (
    <div style={{ padding: '10px 14px', marginBottom: 14, borderRadius: 10, background: 'oklch(0.7 0.2 25 / 0.10)', border: '1px solid oklch(0.7 0.2 25 / 0.35)', display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5, color: 'var(--ink-2)' }}>
      <span style={{ color: 'var(--bad)' }}>⚠</span>
      <span style={{ flex: 1 }}>Couldn't load this, {error.message || 'the server may be unavailable'}.</span>
      {onRetry && <button onClick={onRetry} className="ui-btn" style={{ background: 'none', border: 0, color: 'var(--brand)', cursor: 'pointer', fontWeight: 600, fontSize: 12.5 }}>Retry</button>}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   ASSIGNMENTS
   ═══════════════════════════════════════════════════════════════════════════ */
// A real, varied catalogue the Assessment agent draws from, coding projects,
// larger homeworks, quizzes, and analyses, each with concrete tasks (#11, #16).

export function Assignments({ setScreen }) {
  const { add: toast } = useToast();
  const { open: openModal } = useModal();
  const { data: rawAssignments, loading, error, reload } = useApi(() => API.getAssignments());

  const assignments = React.useMemo(() => {
    if (!rawAssignments) return [];
    return rawAssignments.map(a => ({
      id:       a.id,
      title:    a.title,
      course:   a.course,
      status:   a.status,
      pct:      a.progress || 0,
      grade:    a.grade,
      priority: a.priority || 'med',
      kind:     a.kind || 'homework',
      description: a.description || '',
      tasks:    (() => { try { return typeof a.tasks === 'string' ? JSON.parse(a.tasks || '[]') : (a.tasks || []); } catch { return []; } })(),
      // Interactive steps (Phase 1), present → the exam renders the stepper;
      // absent → the legacy essay renderer.
      steps:    (() => { try { return a.steps_json ? JSON.parse(a.steps_json) : (Array.isArray(a.steps) ? a.steps : []); } catch { return []; } })(),
      est:      a.estimated_minutes ? `${a.estimated_minutes} min` : '-',
      due:      a.due_date ? dueLabel(a.due_date) : '-',
    }));
  }, [rawAssignments]);

  const [tab, setTab]                 = React.useState('all');
  const [expandedId, setExpandedId]   = React.useState(null);
  const [filterPriority, setFilterPriority] = React.useState('all');
  const [examId, setExamId]           = React.useState(null);

  // A course's assignment lives in its lesson, where the brief, the
  // submission box and the rubric feedback are; open it there.
  const openAssignment = (a) => {
    const m = /^as-(cm-(.+)-(\d+|capstone))$/.exec(a.id || '');
    if (m && setScreen) {
      try {
        localStorage.setItem('learnos_open_course', m[2]);
        localStorage.setItem('learnos_open_graded_module', m[1]);
      } catch {}
      setScreen('courses');
      return;
    }
    setExamId(a.id);
  };

  // Full-page examination view (replaces the cramped popup).
  const openExam = assignments.find(a => a.id === examId);
  if (openExam) {
    return <AssignmentExam a={openExam} onClose={() => { setExamId(null); reload(); }} />;
  }

  const filtered = assignments.filter(a => {
    if (tab === 'todo')   return a.status === 'todo' || a.status === 'in-progress';
    if (tab === 'graded') return a.status === 'graded';
    return true;
  }).filter(a => filterPriority === 'all' || a.priority === filterPriority);

  const tabs = [
    { id: 'all',    label: 'All',    n: assignments.length },
    { id: 'todo',   label: 'To do',  n: assignments.filter(a => a.status === 'todo' || a.status === 'in-progress').length },
    { id: 'graded', label: 'Graded', n: assignments.filter(a => a.status === 'graded').length },
  ];
  const statusMeta = { todo: { label: 'Not started', tone: 'neutral' }, 'in-progress': { label: 'In progress', tone: 'accent' }, graded: { label: 'Graded', tone: 'good' } };
  const prMeta     = { high: 'danger', med: 'warn', low: 'neutral' };

  const pending    = assignments.filter(a => a.status !== 'graded').length;
  const avgGrade   = (() => { const g = assignments.filter(a => a.grade != null); return g.length ? Math.round(g.reduce((s, a) => s + a.grade, 0) / g.length) : 0; })();

  return (
    <PageScroll>
      <PageHeader eyebrow={`${pending} pending`} title="Assignments" subtitle="The graded work from your courses: each module's assignment and each capstone, graded against its rubric."
        actions={<><Btn variant="outline" size="md" icon={I.plus} onClick={() => openModal(<CreateAssignmentModal onCreated={() => { reload(); toast('Assignment created', 'success'); }} />)}>Create manually</Btn>
        </>} />
      <ErrorBanner error={error} onRetry={reload} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: SECT_MARGIN }}>
        <RoadmapStat2 icon={I.check}    label="In progress" value={assignments.filter(a => a.status === 'in-progress').length.toString()} sub="active"          color="var(--brand)" />
        <RoadmapStat2 icon={I.clock}    label="Avg grade"   value={avgGrade ? `${avgGrade}%` : '-'}                                       sub="last graded"    color="var(--good)" />
        <RoadmapStat2 icon={I.spark}    label="Pending"     value={pending.toString()}                                                     sub="to complete"    color="var(--brand-3)" />
        <RoadmapStat2 icon={I.calendar} label="Total"       value={assignments.length.toString()}                                          sub="assignments"    color="oklch(0.74 0.18 25)" />
      </div>
      <Card pad={false}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: 6, borderBottom: '1px solid var(--border)' }}>
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} style={{ padding: '8px 14px', borderRadius: 7, border: 0, background: tab === t.id ? 'var(--surface)' : 'transparent', color: tab === t.id ? 'var(--ink)' : 'var(--muted)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, transition: 'all var(--dur-fast)' }}>
              {t.label}<span className="mono" style={{ fontSize: 10.5, color: tab === t.id ? 'var(--ink-2)' : 'var(--muted)' }}>{t.n}</span>
            </button>
          ))}
          <div style={{ flex: 1 }} />
          <select value={filterPriority} onChange={(e) => setFilterPriority(e.target.value)} style={{ appearance: 'none', height: 28, padding: '0 8px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--ink-2)', fontSize: 11, cursor: 'pointer' }}>
            <option value="all">All priorities</option>
            <option value="high">High</option>
            <option value="med">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
        {loading ? (
          <div style={{ padding: 48, textAlign: 'center', color: 'var(--muted)' }}>Loading assignments…</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 48, textAlign: 'center', color: 'var(--muted)', fontSize: 14 }}>
            {assignments.length === 0 ? 'No assignments yet.' : 'No assignments match your filters.'}
          </div>
        ) : filtered.map((a) => (
          <React.Fragment key={a.id}>
            <div className="interactive-row" onClick={() => setExpandedId(expandedId === a.id ? null : a.id)} style={{ display: 'grid', gridTemplateColumns: '1fr 200px 160px 120px 120px', gap: 16, padding: '14px 18px', alignItems: 'center', borderTop: '1px solid var(--border)', cursor: 'pointer', background: expandedId === a.id ? 'var(--surface)' : 'transparent' }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Tag tone={a.kind === 'coding' || a.kind === 'project' ? 'accent' : a.kind === 'quiz' ? 'cyan' : 'neutral'}>{a.kind}</Tag>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--ink)' }}>{a.title}</div>
                </div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>{a.course} · {a.est} · {a.tasks?.length || 0} tasks</div>
              </div>
              <div>
                <Tag tone={(statusMeta[a.status] || statusMeta.todo).tone}>{(statusMeta[a.status] || statusMeta.todo).label}</Tag>
                {a.priority && a.status !== 'graded' && <Tag tone={prMeta[a.priority] || 'neutral'} style={{ marginLeft: 6 }}>{a.priority.toUpperCase()}</Tag>}
              </div>
              <div>
                {a.status === 'graded' ? (
                  <div className="mono" style={{ fontSize: 12, color: 'var(--good)' }}>Graded · {a.grade}%</div>
                ) : (
                  <div>
                    <ProgressBar value={a.pct} height={4} />
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 4 }}>{Math.round(a.pct * 100)}% done</div>
                  </div>
                )}
              </div>
              <div className="mono" style={{ fontSize: 11.5, color: a.due === 'Yesterday' ? 'var(--bad)' : 'var(--ink-2)' }}>{a.due === '-' ? '' : `Due ${a.due}`}</div>
              <div style={{ textAlign: 'right', display: 'flex', gap: 4, justifyContent: 'flex-end', alignItems: 'center' }}>
                {a.status === 'graded' ? (
                  <Btn variant="ghost" iconRight={React.cloneElement(I.arrowR, { size: 13 })} onClick={(e) => { e.stopPropagation(); openAssignment(a); }}>Review</Btn>
                ) : (
                  <Btn variant={a.status === 'in-progress' ? 'outline' : 'primary'} iconRight={React.cloneElement(I.arrowR, { size: 13 })}
                    onClick={(e) => { e.stopPropagation(); openAssignment(a); }}>
                    {a.status === 'in-progress' ? 'Continue' : 'Open'}
                  </Btn>
                )}
                <Btn variant="ghost" size="sm" title="Delete assignment"
                  onClick={async (e) => { e.stopPropagation(); try { await API.deleteAssignment(a.id); reload(); toast('Assignment deleted', 'info'); } catch { toast('Could not delete assignment', 'error'); } }}
                  style={{ color: 'var(--muted)' }}>{React.cloneElement(I.x, { size: 14 })}</Btn>
              </div>
            </div>
            {expandedId === a.id && (
              <div style={{ padding: '16px 18px', borderTop: '1px solid var(--border)', background: 'var(--surface)', animation: 'pageEnter var(--dur-fast) var(--ease-out)' }}>
                <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.6 }}>
                  {a.status === 'graded' ? `Submitted and graded: ${a.grade}%` : `Progress: ${Math.round(a.pct * 100)}% · Estimated time: ${a.est}`}
                </div>
              </div>
            )}
          </React.Fragment>
        ))}
      </Card>
    </PageScroll>
  );
}

function RoadmapStat2({ icon, label, value, sub, color }) {
  return (
    <Card style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <span style={{ width: 40, height: 40, borderRadius: 9, background: `color-mix(in oklch, ${color} 18%, transparent)`, color, border: `1px solid color-mix(in oklch, ${color} 35%, transparent)`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{icon}</span>
      <div>
        <div className="cap">{label}</div>
        <div className="display" style={{ fontSize: 22, marginTop: 2, color: 'var(--ink)' }}>{value}</div>
        <div className="mono" style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 2 }}>{sub}</div>
      </div>
    </Card>
  );
}

// Real work surface: description + task checklist + written submission → LLM grading.
// Full-page examination, a real, Coursera-grade assignment experience with a
// two-column layout, requirements checklist, a proper work surface (autosaving,
// monospace for coding), AI grading and a detailed rubric.
const EXAM_KIND = {
  coding:   { label: 'Coding exercise', color: 'oklch(0.72 0.17 200)', icon: 'api' },
  project:  { label: 'Project',         color: 'var(--brand-3)',        icon: 'spark' },
  quiz:     { label: 'Quiz',            color: 'oklch(0.74 0.18 25)',   icon: 'check' },
  analysis: { label: 'Analysis',        color: 'oklch(0.74 0.16 155)',  icon: 'chart' },
  homework: { label: 'Homework',        color: 'var(--brand)',          icon: 'book' },
};

function AssignmentExam({ a, onClose }) {
  // Interactive, auto-graded assignments (Phase 1) render the stepper; older
  // essay-style assignments keep the legacy single-textarea flow below.
  if (Array.isArray(a.steps) && a.steps.length) return <StepAssignment a={a} onClose={onClose} />;
  const { add: toast } = useToast();
  const total = a.tasks?.length || 0;
  const [submission, setSubmission] = React.useState('');
  const [checked, setChecked] = React.useState(() => (a.tasks || []).map(() => a.status === 'graded'));
  const [grading, setGrading] = React.useState(false);
  const [feedback, setFeedback] = React.useState(null);
  const [gradingFailure, setGradingFailure] = React.useState(null);
  const isGraded = a.status === 'graded';
  const isCoding = a.kind === 'coding';
  const meta = EXAM_KIND[a.kind] || { label: 'Assignment', color: 'var(--brand)', icon: 'book' };
  const storeKey = `learnos_exam_${a.id}`;

  React.useEffect(() => {
    let alive = true;
    let draft = null;
    try { draft = localStorage.getItem(storeKey); } catch {}
    if (draft) setSubmission(draft);
    API.getAssignmentSubmission(a.id).then(res => {
      if (!alive) return;
      const failure = assignmentGradingFailure(res);
      if (failure) setGradingFailure(failure);
      if (!res?.submission) return;
      if (res.submission.body_md && !draft) setSubmission(res.submission.body_md);
      if (res.status === 'graded' && res.submission.grade != null) {
        let rubric = []; try { rubric = JSON.parse(res.submission.rubric_json || '[]'); } catch {}
        setFeedback({ grade: res.submission.grade, feedback_md: res.submission.feedback_md, rubric });
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, [a.id]);

  // Autosave the draft locally.
  React.useEffect(() => { try { localStorage.setItem(storeKey, submission); } catch {} }, [storeKey, submission]);

  const submit = async () => {
    if (!submission.trim()) { toast('Write your submission before submitting', 'error'); return; }
    setGrading(true);
    try {
      await API.submitAssignment(a.id, submission.trim());
      setGradingFailure(null);
      toast('Submitted, the Assessment agent is grading your work…', 'info');
      let graded = null;
      for (let i = 0; i < 30; i++) {
        await new Promise(r => setTimeout(r, 2000));
        const poll = await API.getAssignmentSubmission(a.id).catch(() => null);
        if (poll?.status === 'failed') {
          setGradingFailure(assignmentGradingFailure(poll));
          return;
        }
        if (poll?.status === 'graded') { graded = poll.submission; break; }
      }
      if (graded) {
        let rubric = []; try { rubric = JSON.parse(graded.rubric_json || '[]'); } catch {}
        setFeedback({ grade: graded.grade, feedback_md: graded.feedback_md, rubric });
        toast(`Graded: ${graded.grade}%`, graded.grade >= 70 ? 'success' : 'info');
      } else {
        setFeedback({ grade: null, feedback_md: '**Grading in progress…** The Assessment agent is still reviewing your work, reopen this assignment shortly to see the result.', rubric: [] });
      }
    } catch (e) { toast(e.message || 'Could not submit for grading', 'error'); }
    finally { setGrading(false); }
  };

  const grade = feedback?.grade ?? a.grade;
  const doneT = checked.filter(Boolean).length;
  const gradeColor = grade == null ? 'var(--muted)' : grade >= 80 ? 'var(--good)' : grade >= 60 ? 'var(--warn)' : 'var(--bad)';
  const prTone = { high: 'danger', med: 'warn', low: 'neutral' }[a.priority] || 'neutral';

  return (
    <PageScroll>
      <button onClick={onClose} className="ui-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'none', border: 0, color: 'var(--muted)', fontSize: 12, marginBottom: 14, cursor: 'pointer' }}>
        {React.cloneElement(I.chevronL, { size: 14 })} Assignments
      </button>

      {/* Header */}
      <Card style={{ padding: 22, marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 20 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px', borderRadius: 999, fontSize: 11.5, fontWeight: 600, background: `color-mix(in oklch, ${meta.color} 16%, transparent)`, color: meta.color, border: `1px solid color-mix(in oklch, ${meta.color} 35%, transparent)` }}>
                {React.cloneElement(I[meta.icon] || I.book, { size: 12 })} {meta.label}
              </span>
              {a.course && <Tag>{a.course}</Tag>}
              <Tag tone={prTone}>{a.priority} priority</Tag>
              {isGraded && <Tag tone="good">Graded</Tag>}
            </div>
            <h1 className="display" style={{ fontSize: 28, color: 'var(--ink)', margin: '2px 0 10px' }}>{a.title}</h1>
            <div style={{ display: 'flex', gap: 18, fontSize: 12, color: 'var(--muted)' }}>
              <span>⏱ {a.est}</span><span>📅 Due {a.due}</span><span>✓ {total} requirement{total === 1 ? '' : 's'}</span>
            </div>
          </div>
          {grade != null && <Ring value={grade / 100} size={78} sw={7} color={gradeColor} label={`${grade}%`} />}
        </div>
      </Card>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.7fr) minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
        {/* Main */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card style={{ padding: 20 }}>
            <SectionHead title="Overview" />
            <MarkdownText prose text={a.description || 'This assignment applies the module’s objectives. Complete every requirement below in your submission.'} />
          </Card>

          {total > 0 && (
            <Card style={{ padding: 20 }}>
              <SectionHead title={`Requirements (${doneT}/${total})`} subtitle="Tick these off as you address each in your submission." />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {a.tasks.map((t, i) => (
                  <label key={i} className="hover-lift" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px', borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)', cursor: 'pointer' }}>
                    <input type="checkbox" checked={checked[i]} onChange={() => setChecked(c => c.map((v, j) => j === i ? !v : v))} style={{ marginTop: 3, accentColor: 'var(--brand)' }} />
                    <span style={{ fontSize: 13.5, color: checked[i] ? 'var(--muted)' : 'var(--ink)', textDecoration: checked[i] ? 'line-through' : 'none', lineHeight: 1.55 }}><span className="mono" style={{ color: 'var(--brand)', marginRight: 6 }}>{i + 1}.</span>{t}</span>
                  </label>
                ))}
              </div>
            </Card>
          )}

          <Card style={{ padding: 20 }}>
            <SectionHead title={isCoding ? 'Your solution (code)' : 'Your submission'} subtitle={isGraded ? 'Submitted, reviewed below.' : 'Autosaves as you type. The Assessment agent grades it against the requirements.'} />
            {grading && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', background: 'var(--accent-soft)', border: '1px solid var(--accent-line)', borderRadius: 8, marginBottom: 12 }}>
                <span style={{ display: 'inline-flex', gap: 4 }}>{[0, 1, 2].map(i => <span key={i} style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--brand)', animation: `ldot 1s ease-in-out ${i * 0.15}s infinite` }} />)}</span>
                <span style={{ fontSize: 13 }}>Assessment agent is grading your submission…</span>
              </div>
            )}
            <textarea
              value={submission}
              onChange={e => setSubmission(e.target.value)}
              disabled={isGraded || grading}
              placeholder={isCoding ? '// Paste or write your code here…' : 'Write your answer, analysis, or solution here, address each requirement above.'}
              rows={isCoding ? 16 : 12}
              style={{ width: '100%', padding: '12px 14px', background: isCoding ? 'oklch(0.12 0.02 270)' : 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--ink)', fontSize: isCoding ? 12.5 : 13.5, resize: 'vertical', fontFamily: isCoding ? 'var(--font-mono)' : 'var(--font-body)', lineHeight: 1.6 }}
            />
            <div style={{ display: 'flex', alignItems: 'center', marginTop: 10 }}>
              <span className="mono" style={{ fontSize: 10.5, color: 'var(--muted)' }}>{submission.trim().split(/\s+/).filter(Boolean).length} words · {submission.length} chars</span>
              <div style={{ flex: 1 }} />
              {!isGraded && <Btn variant="primary" disabled={grading || !submission.trim()} onClick={submit}>{grading ? 'Grading…' : 'Submit for grading'}</Btn>}
            </div>
          </Card>

          {gradingFailure && <div className="tutor-error" role="alert"><MarkdownText text={gradingFailure} /></div>}
          {feedback?.feedback_md && !grading && !gradingFailure && (
            <Card style={{ padding: 20, animation: 'pageEnter var(--dur-normal) var(--ease-out)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                <Ring value={(grade || 0) / 100} size={56} sw={6} color={gradeColor} label={grade != null ? `${grade}%` : '…'} />
                <div>
                  <div className="display" style={{ fontSize: 18, color: 'var(--ink)' }}>{grade >= 85 ? 'Strong work' : grade >= 70 ? 'Satisfactory' : grade == null ? 'Grading…' : 'Needs improvement'}</div>
                  <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>Graded by the Assessment agent</div>
                </div>
              </div>
              {feedback.rubric?.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                  <div className="cap" style={{ marginBottom: 8 }}>Rubric</div>
                  {feedback.rubric.map((r, i) => (
                    <div key={i} style={{ padding: '8px 0', borderTop: i === 0 ? 'none' : '1px solid var(--border)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                        <span style={{ fontSize: 12.5, color: 'var(--ink)', flex: 1 }}>{r.criterion}</span>
                        <span className="mono" style={{ fontSize: 12, color: r.score >= 80 ? 'var(--good)' : r.score >= 60 ? 'var(--warn)' : 'var(--bad)' }}>{r.score}%</span>
                      </div>
                      <ProgressBar value={(r.score || 0) / 100} height={4} gradient={false} track="var(--surface-3)" />
                      {r.why && <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 5, lineHeight: 1.5 }}>{r.why}</div>}
                    </div>
                  ))}
                </div>
              )}
              <div className="cap" style={{ marginBottom: 6 }}>Feedback</div>
              <div style={{ fontSize: 13.5, lineHeight: 1.65 }}><MarkdownText text={feedback.feedback_md} /></div>
            </Card>
          )}
        </div>

        {/* Sidebar */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card style={{ padding: 18 }}>
            <div className="cap" style={{ marginBottom: 10 }}>How you'll be graded</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.6 }}>
              The Assessment agent scores your submission against each requirement, returns a per-criterion rubric with feedback, and the grade flows into your mastery and XP. Address every requirement explicitly.
            </div>
          </Card>
          <Card style={{ padding: 18 }}>
            <div className="cap" style={{ marginBottom: 10 }}>Tips</div>
            <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.7 }}>
              <li>Be concrete, show your reasoning and steps.</li>
              {isCoding && <li>Include working code and note how to run it.</li>}
              <li>Reference the module's lessons and resources.</li>
              <li>Your draft autosaves, you can leave and return.</li>
            </ul>
          </Card>
        </div>
      </div>
    </PageScroll>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   Interactive, auto-graded assignments (Phase 1)

   Instead of one essay box + cosmetic checkboxes, an assignment is an ordered
   list of steps the learner actually DOES: multiple-choice concept checks, a
   coding task they write and RUN against real test cases, and at most one short
   focused answer. Every step is graded, MCQ and code deterministically, short
   answers by the Assessment agent, and the overall grade is a weighted mix.
   ───────────────────────────────────────────────────────────────────────────── */
const STEP_LANG_LABEL = { python: 'Python', javascript: 'JavaScript', cpp: 'C++', c: 'C', java: 'Java', go: 'Go' };
const STEP_TYPE_META = {
  mcq:  { label: 'Concept check', color: 'var(--brand-2)',        icon: 'check' },
  code: { label: 'Coding task',   color: 'oklch(0.76 0.16 145)',  icon: 'spark' },
  short:{ label: 'Short answer',  color: 'oklch(0.74 0.17 220)',  icon: 'book' },
  written:{ label: 'Written',     color: 'oklch(0.74 0.17 220)',  icon: 'book' },
};
const stepSleep = (ms) => new Promise(r => setTimeout(r, ms));

function StepAssignment({ a, onClose }) {
  const { add: toast } = useToast();
  const steps = a.steps;
  const storeKey = `learnos_stepasgn_${a.id}`;
  const [answers, setAnswers] = React.useState({});
  const [grading, setGrading] = React.useState(false);
  const [result, setResult]   = React.useState(null); // { grade, feedback_md, rubric, steps_result }
  const [gradingFailure, setGradingFailure] = React.useState(null);
  const graded = !!result;

  React.useEffect(() => {
    let alive = true;
    let draft = {};
    try { draft = JSON.parse(localStorage.getItem(storeKey) || '{}'); } catch {}
    if (Object.keys(draft).length) setAnswers(draft);
    API.getAssignmentSubmission(a.id).then(res => {
      if (!alive) return;
      const failure = assignmentGradingFailure(res);
      if (failure) setGradingFailure(failure);
      if (!res?.submission) return;
      const sub = res.submission;
      let saved = {}; try { saved = JSON.parse(sub.answers_json || '{}'); } catch {}
      if (Object.keys(saved).length && !Object.keys(draft).length) setAnswers(saved);
      if (res.status === 'graded' && sub.grade != null) {
        let sr = {}; try { sr = JSON.parse(sub.steps_result_json || '{}'); } catch {}
        let rubric = []; try { rubric = JSON.parse(sub.rubric_json || '[]'); } catch {}
        if (Object.keys(saved).length) setAnswers(saved);
        setResult({ grade: sub.grade, feedback_md: sub.feedback_md, rubric, steps_result: sr });
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, [a.id]);

  React.useEffect(() => { if (!graded) { try { localStorage.setItem(storeKey, JSON.stringify(answers)); } catch {} } }, [answers, graded, storeKey]);

  const setAns = (id, patch) => setAnswers(prev => ({ ...prev, [id]: { ...(prev[id] || {}), ...patch } }));

  const isAttempted = (s) => {
    const ans = answers[s.id] || {};
    if (s.type === 'mcq') return Number.isInteger(ans.selected_idx);
    if (s.type === 'code') return (ans.code || '').trim().length > 0;
    return (ans.text || '').trim().length > 0;
  };
  const attempted = steps.filter(isAttempted).length;

  const submit = async () => {
    setGrading(true);
    try {
      await API.submitAssignmentSteps(a.id, answers);
      setGradingFailure(null);
      toast('Submitted, grading each step…', 'info');
      let final = null;
      for (let i = 0; i < 40; i++) {
        await stepSleep(2000);
        const poll = await API.getAssignmentSubmission(a.id).catch(() => null);
        if (poll?.status === 'failed') {
          setGradingFailure(assignmentGradingFailure(poll));
          return;
        }
        if (poll?.status === 'graded') { final = poll.submission; break; }
      }
      if (final) {
        let sr = {}; try { sr = JSON.parse(final.steps_result_json || '{}'); } catch {}
        let rubric = []; try { rubric = JSON.parse(final.rubric_json || '[]'); } catch {}
        setResult({ grade: final.grade, feedback_md: final.feedback_md, rubric, steps_result: sr });
        try { localStorage.removeItem(storeKey); } catch {}
        toast(`Graded: ${final.grade}%`, final.grade >= 70 ? 'success' : 'info');
        window.scrollTo?.({ top: 0, behavior: 'smooth' });
      } else {
        toast('Still grading, reopen shortly to see your result.', 'info');
      }
    } catch (e) { toast(e.message || 'Could not submit for grading', 'error'); }
    finally { setGrading(false); }
  };

  const grade = result?.grade;
  const gradeColor = grade == null ? 'var(--muted)' : grade >= 80 ? 'var(--good)' : grade >= 60 ? 'var(--warn)' : 'var(--bad)';
  const meta = EXAM_KIND[a.kind] || { label: 'Assignment', color: 'var(--brand)', icon: 'book' };

  return (
    <PageScroll>
      <button onClick={onClose} className="ui-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'none', border: 0, color: 'var(--muted)', fontSize: 12, marginBottom: 14, cursor: 'pointer' }}>
        {React.cloneElement(I.chevronL, { size: 14 })} Assignments
      </button>

      <Card style={{ padding: 22, marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 20 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px', borderRadius: 999, fontSize: 11.5, fontWeight: 600, background: `color-mix(in oklch, ${meta.color} 16%, transparent)`, color: meta.color, border: `1px solid color-mix(in oklch, ${meta.color} 35%, transparent)` }}>
                {React.cloneElement(I[meta.icon] || I.book, { size: 12 })} {meta.label}
              </span>
              {a.course && <Tag>{a.course}</Tag>}
              <Tag tone="accent">{steps.length} interactive steps</Tag>
              {graded && <Tag tone="good">Graded</Tag>}
            </div>
            <h1 className="display" style={{ fontSize: 28, color: 'var(--ink)', margin: '2px 0 10px' }}>{a.title}</h1>
            <MarkdownText prose text={a.description || 'Work through each step below. Run your code, answer the checks, and submit for grading.'} />
          </div>
          {grade != null && <Ring value={grade / 100} size={78} sw={7} color={gradeColor} label={`${grade}%`} />}
        </div>
      </Card>

      {gradingFailure && <div className="tutor-error" role="alert"><MarkdownText text={gradingFailure} /></div>}
      {result?.feedback_md && (
        <Card style={{ padding: 20, marginBottom: 16, animation: 'pageEnter var(--dur-normal) var(--ease-out)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: gradeColor }}>{grade >= 85 ? 'Strong work' : grade >= 70 ? 'Passed' : 'Keep going'}</span>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>· graded step-by-step by the Assessment agent</span>
          </div>
          <div style={{ fontSize: 13.5, lineHeight: 1.65 }}><MarkdownText text={result.feedback_md} /></div>
        </Card>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {steps.map((s, i) => (
          <StepCard key={s.id} a={a} step={s} idx={i} answer={answers[s.id] || {}} setAns={(patch) => setAns(s.id, patch)}
            disabled={graded || grading} graded={graded} stepResult={result?.steps_result?.[s.id]} />
        ))}
      </div>

      {!graded && (
        <div style={{ position: 'sticky', bottom: 0, marginTop: 18, padding: '14px 18px', borderRadius: 12, background: 'color-mix(in oklch, var(--surface) 92%, transparent)', backdropFilter: 'blur(8px)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{ flex: 1 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
              <span className="cap">{attempted}/{steps.length} steps attempted</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>{Math.round((attempted / steps.length) * 100)}%</span>
            </div>
            <ProgressBar value={attempted / steps.length} height={6} />
          </div>
          <Btn variant="primary" size="md" disabled={grading || attempted === 0} onClick={submit}>
            {grading ? 'Grading…' : 'Submit for grading'}
          </Btn>
        </div>
      )}
    </PageScroll>
  );
}

// One step, rendered by type. Autosaves through setAns; shows its own graded
// result once the assignment has been submitted.
function StepCard({ a, step, idx, answer, setAns, disabled, graded, stepResult }) {
  const tm = STEP_TYPE_META[step.type] || STEP_TYPE_META.short;
  const badge = stepResult ? (stepResult.passed ? { t: `✓ ${stepResult.score}%`, c: 'var(--good)' } : stepResult.score >= 60 ? { t: `${stepResult.score}%`, c: 'var(--warn)' } : { t: `${stepResult.score}%`, c: 'var(--bad)' }) : null;
  return (
    <Card style={{ padding: 20, borderColor: badge ? `color-mix(in oklch, ${badge.c} 45%, var(--border))` : undefined }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
        <span style={{ width: 26, height: 26, borderRadius: 7, background: 'var(--surface)', border: '1px solid var(--border)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, color: 'var(--brand)' }}>{idx + 1}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 9px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: `color-mix(in oklch, ${tm.color} 16%, transparent)`, color: tm.color, border: `1px solid color-mix(in oklch, ${tm.color} 35%, transparent)` }}>
          {React.cloneElement(I[tm.icon] || I.book, { size: 11 })} {tm.label}
        </span>
        {step.weight > 1 && <span className="mono" style={{ fontSize: 10.5, color: 'var(--muted)' }}>weight ×{step.weight}</span>}
        <span style={{ flex: 1 }} />
        {badge && <span style={{ fontSize: 12.5, fontWeight: 700, color: badge.c }}>{badge.t}</span>}
      </div>

      <div style={{ fontSize: 14.5, color: 'var(--ink)', lineHeight: 1.6, marginBottom: 14 }}><MarkdownText text={step.prompt} /></div>

      {step.type === 'mcq'  && <McqStepBody step={step} answer={answer} setAns={setAns} disabled={disabled} stepResult={stepResult} />}
      {step.type === 'code' && <CodeStepBody a={a} step={step} answer={answer} setAns={setAns} disabled={disabled} stepResult={stepResult} />}
      {(step.type === 'short' || step.type === 'written') && <ShortStepBody step={step} answer={answer} setAns={setAns} disabled={disabled} stepResult={stepResult} />}
    </Card>
  );
}

function McqStepBody({ step, answer, setAns, disabled, stepResult }) {
  const sel = Number.isInteger(answer.selected_idx) ? answer.selected_idx : -1;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {step.choices.map((c, i) => {
        const chosen = sel === i;
        const isCorrect = stepResult && i === stepResult.correctIdx;
        const isWrongPick = stepResult && chosen && i !== stepResult.correctIdx;
        const border = isCorrect ? 'var(--good)' : isWrongPick ? 'var(--bad)' : chosen ? 'var(--accent-line)' : 'var(--border)';
        const bg = isCorrect ? 'color-mix(in oklch, var(--good) 12%, transparent)' : isWrongPick ? 'color-mix(in oklch, var(--bad) 12%, transparent)' : chosen ? 'var(--accent-soft)' : 'var(--surface)';
        return (
          <label key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 8, background: bg, border: `1px solid ${border}`, cursor: disabled ? 'default' : 'pointer' }}>
            <input type="radio" name={`mcq-${step.id}`} checked={chosen} disabled={disabled} onChange={() => setAns({ selected_idx: i })} style={{ accentColor: 'var(--brand)' }} />
            <span style={{ fontSize: 13.5, color: 'var(--ink)', flex: 1 }}>{c}</span>
            {isCorrect && <span style={{ color: 'var(--good)', fontSize: 12, fontWeight: 700 }}>correct</span>}
            {isWrongPick && <span style={{ color: 'var(--bad)', fontSize: 12, fontWeight: 700 }}>your pick</span>}
          </label>
        );
      })}
      {stepResult && step.explanation && (
        <div style={{ marginTop: 4, padding: '10px 12px', borderRadius: 8, background: 'var(--surface-2)', border: '1px solid var(--border)', fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>
          <strong style={{ color: 'var(--ink)' }}>Why:</strong> {step.explanation}
        </div>
      )}
    </div>
  );
}

function ShortStepBody({ step, answer, setAns, disabled, stepResult }) {
  const text = answer.text || '';
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return (
    <div>
      {step.guidance && !stepResult && (
        <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8, lineHeight: 1.5 }}>
          <strong style={{ color: 'var(--ink-2)' }}>Aim for:</strong> {step.guidance}
        </div>
      )}
      <textarea
        value={text} disabled={disabled}
        onChange={e => setAns({ text: e.target.value })}
        placeholder={`A focused ${step.min_words ? `~${step.min_words}-word` : 'short'} answer, no essay needed.`}
        rows={4}
        style={{ width: '100%', padding: '12px 14px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--ink)', fontSize: 13.5, resize: 'vertical', fontFamily: 'var(--font-body)', lineHeight: 1.6 }}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6 }}>
        <span className="mono" style={{ fontSize: 10.5, color: words >= (step.min_words || 0) ? 'var(--good)' : 'var(--muted)' }}>{words} words{step.min_words ? ` · aim ~${step.min_words}` : ''}</span>
      </div>
      {stepResult?.feedback && (
        <div style={{ marginTop: 8, padding: '10px 12px', borderRadius: 8, background: 'var(--surface-2)', border: '1px solid var(--border)', fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.55 }}>
          <strong style={{ color: 'var(--ink)' }}>Feedback:</strong> {stepResult.feedback}
        </div>
      )}
    </div>
  );
}

function CodeStepBody({ a, step, answer, setAns, disabled, stepResult }) {
  const { add: toast } = useToast();
  const [running, setRunning] = React.useState(false);
  const [runOut, setRunOut] = React.useState(null);
  const code = answer.code ?? step.starter_code ?? '';
  const setCode = (v) => setAns({ code: v });

  const run = async () => {
    setRunning(true); setRunOut(null);
    try { setRunOut(await API.runAssignmentStep(a.id, step.id, code)); }
    catch (e) { toast(e.message || 'Could not run your code', 'error'); }
    finally { setRunning(false); }
  };

  const tests = runOut?.tests;
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
        <span className="mono" style={{ fontSize: 10.5, padding: '3px 9px', borderRadius: 999, textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 700, background: 'color-mix(in oklch, var(--brand-3) 16%, transparent)', color: 'var(--brand-3)', border: '1px solid color-mix(in oklch, var(--brand-3) 35%, transparent)' }}>{STEP_LANG_LABEL[step.language] || step.language}</span>
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>Write it, run it against the sample tests, then submit.</span>
        <span style={{ flex: 1 }} />
        <Btn variant="primary" size="sm" disabled={disabled || running} icon={React.cloneElement(I.play || I.spark, { size: 13 })} onClick={run}>{running ? 'Running…' : 'Run'}</Btn>
      </div>
      <CodeEditor value={code} onChange={setCode} language={step.language} disabled={disabled} minHeight={260} />

      {runOut && (
        <div style={{ marginTop: 12 }}>
          {tests && (
            <div style={{ padding: 12, borderRadius: 10, marginBottom: 10, background: 'var(--surface-2)', border: `1px solid ${tests.passed ? 'color-mix(in oklch, var(--good) 40%, var(--border))' : 'color-mix(in oklch, var(--bad) 35%, var(--border))'}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: tests.passed ? 'var(--good)' : 'var(--ink)' }}>{tests.passed ? '✓ Sample tests passed' : `${tests.passedCount}/${tests.total} sample tests passed`}</span>
                <div style={{ flex: 1 }}><ProgressBar value={tests.total ? tests.passedCount / tests.total : 0} height={5} /></div>
                <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>{tests.score}%</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {(tests.cases || []).map((c, i) => (
                  <div key={i} style={{ display: 'flex', gap: 8, fontSize: 12, alignItems: 'flex-start' }}>
                    <span style={{ color: c.passed ? 'var(--good)' : 'var(--bad)', flexShrink: 0 }}>{c.passed ? '✓' : '✕'}</span>
                    <span style={{ color: 'var(--ink-2)', flex: 1 }}>
                      {c.name}{!c.passed && !c.hidden && 'actual' in c && <span style={{ color: 'var(--muted)' }}>, expected {JSON.stringify(c.expected)}, got {JSON.stringify(c.actual)}</span>}
                      {!c.passed && c.error && <span style={{ color: 'var(--bad)' }}>, {c.error}</span>}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="cap" style={{ marginBottom: 6 }}>Output</div>
          <pre style={{ margin: 0, padding: 12, borderRadius: 10, maxHeight: 220, overflow: 'auto', background: 'oklch(0.16 0.02 270)', color: 'oklch(0.88 0.02 270)', border: '1px solid var(--border)', fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {runOut.stdout || (runOut.stderr ? '' : '(no output)')}
            {runOut.stderr && <span style={{ color: 'oklch(0.75 0.17 25)' }}>{runOut.stdout ? '\n' : ''}{runOut.stderr}</span>}
          </pre>
          {(runOut.error || runOut.exitCode != null) && (
            <div style={{ fontSize: 11.5, color: runOut.error ? 'var(--bad)' : 'var(--muted)', marginTop: 7 }}>{runOut.error || `Exited with code ${runOut.exitCode}${runOut.durationMs != null ? ` in ${runOut.durationMs} ms` : ''}`}</div>
          )}
        </div>
      )}

      {stepResult && (
        <div style={{ marginTop: 12, padding: '10px 14px', borderRadius: 8, background: 'var(--surface-2)', border: `1px solid color-mix(in oklch, ${stepResult.passed ? 'var(--good)' : 'var(--bad)'} 35%, var(--border))`, fontSize: 12.5, color: 'var(--ink-2)' }}>
          <strong style={{ color: 'var(--ink)' }}>Graded:</strong> {stepResult.total ? `${stepResult.passedCount}/${stepResult.total} test cases passed (incl. hidden) · ${stepResult.score}%` : `${stepResult.score}%`}{stepResult.error ? ` · ${stepResult.error}` : ''}
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   FLASHCARDS
   ═══════════════════════════════════════════════════════════════════════════ */
export function Flashcards() {
  const { add: toast } = useToast();
  const { open: openModal, close: closeModal } = useModal();
  const { data: rawCards, loading, error, reload } = useApi(() => API.getFlashcardsDue());
  // Decks (all cards, not just due), so we can tell "empty deck, go generate"
  // apart from "caught up for today", and show what's in the deck at all.
  const { data: decks, reload: reloadDecks } = useApi(() => API.getFlashcardDecks());
  const totalCards = (decks || []).reduce((s, d) => s + (d.total || 0), 0);
  const reloadAll = () => { reload(); reloadDecks(); };
  const openGenerate = () => openModal(<GenerateDeckModal onDone={() => { closeModal(); reloadAll(); }} />);

  const cards = React.useMemo(() => {
    if (!rawCards) return [];
    return rawCards.map(c => ({
      id:       c.id,
      deck:     c.deck,
      q:        c.front,
      a:        c.back,
      interval: c.interval_days ? `${c.interval_days}d` : 'new',
      preview:  c.preview || null,  // FSRS per-grade "next due" from the server
    }));
  }, [rawCards]);

  const [idx, setIdx]                         = React.useState(0);
  const [flipped, setFlipped]                 = React.useState(false);
  const [reviewed, setReviewed]               = React.useState({});
  const [sessionComplete, setSessionComplete] = React.useState(false);

  const card  = cards[idx];
  const total = cards.length;
  const done  = Object.keys(reviewed).length;

  const grade = async (g) => {
    if (!flipped || !card) return;
    setReviewed(r => ({ ...r, [card.id]: g }));
    setFlipped(false);
    // The server's SM-2 scheduler keys off the STRING grade ('again'|'hard'|
    // 'good'|'easy'). Sending a number made every review score identically,
    // never re-queued "Again" cards, and always awarded the fallback XP.
    const res = await API.reviewFlashcard(card.id, { grade: g }).catch(() => null);
    if (res) {
      const when = res.next_review ? new Date(res.next_review).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : null;
      toast(when ? `Next review ${when}${res.xp_earned ? ` · +${res.xp_earned} XP` : ''}` : 'Review saved', 'success');
    } else {
      toast('Could not save this review', 'error');
    }
    if (idx < total - 1) setIdx(idx + 1);
    else { setSessionComplete(true); reload(); }
  };

  const resetSession = () => { setIdx(0); setFlipped(false); setReviewed({}); setSessionComplete(false); };

  if (loading) {
    return (
      <PageScroll>
        <div style={{ padding: 48, textAlign: 'center', color: 'var(--muted)' }}>Loading cards…</div>
      </PageScroll>
    );
  }

  return (
    <PageScroll>
      <PageHeader eyebrow={sessionComplete ? `Review complete! · ${total} cards reviewed` : `Review · ${done} / ${total} due today`} title="Spaced review" subtitle="Built from your courses' questions and the ones you get wrong, resurfaced on a spacing schedule so it sticks before the next assignment."
        actions={<>
          <Btn variant="outline" icon={I.spark} onClick={openGenerate}>Generate from a course</Btn>
          <Btn variant="ghost" icon={I.plus} onClick={() => openModal(<CreateCardsModal onCreated={() => { closeModal(); reloadAll(); toast('Cards created!', 'success'); }} />)}>Create cards</Btn>
          <Btn variant="primary" size="md" icon={I.play} onClick={() => {
            if (sessionComplete) return resetSession();
            if (totalCards === 0) return openGenerate();  // nothing to review yet, fill the deck
            if (total === 0) return toast("You're caught up, nothing due today", 'info');
            // Previously this branch did nothing at all, the primary CTA was
            // dead whenever cards were actually due. Advance to the next
            // unreviewed card (or flip the current one).
            const nextIdx = cards.findIndex((c, i) => i >= idx && !reviewed[c.id]);
            const target = nextIdx === -1 ? cards.findIndex(c => !reviewed[c.id]) : nextIdx;
            if (target === -1) { setSessionComplete(true); return; }
            if (target === idx) setFlipped(f => !f); else setIdx(target);
          }}>{sessionComplete ? 'New session' : totalCards === 0 ? 'Generate cards' : total === 0 ? 'All caught up' : 'Continue'}</Btn>
        </>} />
      <ErrorBanner error={error} onRetry={reload} />
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: SECT_MARGIN }}>
        <Card pad={false} style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 18 }}>
          {totalCards === 0 ? (
            <div style={{ minHeight: 280, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, textAlign: 'center', padding: '0 24px' }}>
              <div style={{ fontSize: 44 }}>🗂️</div>
              <div className="display" style={{ fontSize: 24, color: 'var(--ink)' }}>Your review deck is empty</div>
              <div style={{ fontSize: 13.5, color: 'var(--muted)', lineHeight: 1.6, maxWidth: 420 }}>
                Spaced review works best fed from what you're studying. Turn a course's questions into
                a deck, then review a little each day so it's locked in before the assignment. Anything
                you miss on a graded quiz is added here automatically.
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <Btn variant="primary" size="md" icon={I.spark} onClick={openGenerate}>Generate from a course</Btn>
                <Btn variant="outline" size="md" icon={I.plus} onClick={() => openModal(<CreateCardsModal onCreated={() => { closeModal(); reloadAll(); toast('Cards created!', 'success'); }} />)}>Add manually</Btn>
              </div>
            </div>
          ) : total === 0 ? (
            <div style={{ minHeight: 280, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, textAlign: 'center' }}>
              <div style={{ fontSize: 48 }}>✨</div>
              <div className="display" style={{ fontSize: 24, color: 'var(--ink)' }}>All caught up!</div>
              <div style={{ fontSize: 14, color: 'var(--muted)' }}>Nothing due today across your {totalCards} card{totalCards === 1 ? '' : 's'}. Come back tomorrow, or add more.</div>
              <Btn variant="outline" size="sm" icon={I.spark} onClick={openGenerate} style={{ marginTop: 4 }}>Generate more from a course</Btn>
            </div>
          ) : sessionComplete ? (
            <div style={{ minHeight: 280, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
              <div style={{ fontSize: 48 }}>🎉</div>
              <div className="display" style={{ fontSize: 24, color: 'var(--ink)' }}>Session Complete!</div>
              <div style={{ fontSize: 14, color: 'var(--muted)' }}>You reviewed {total} cards. Great work!</div>
              <Btn variant="primary" size="md" onClick={resetSession}>Start another session</Btn>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <Tag tone="cyan">{card.deck}</Tag>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>card {idx + 1} of {total} · interval {card.interval}</span>
                  <button title="Delete this card" onClick={async () => {
                    try {
                      await API.deleteFlashcard(card.id);
                      toast('Card deleted', 'info');
                      setFlipped(false);
                      const remaining = total - 1;
                      if (remaining <= 0) setSessionComplete(true);
                      else if (idx >= remaining) setIdx(remaining - 1);
                      reload();
                    } catch { toast('Could not delete card', 'error'); }
                  }} className="ui-btn" style={{ background: 'none', border: 0, color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', cursor: 'pointer', padding: 4 }}>
                    {React.cloneElement(I.x, { size: 14 })}
                  </button>
                </div>
              </div>
              <div onClick={() => setFlipped(f => !f)} style={{ cursor: 'pointer', minHeight: 240, borderRadius: 14, background: 'linear-gradient(135deg, oklch(0.22 0.05 295), oklch(0.18 0.04 250))', border: '1px solid var(--accent-line)', padding: 30, display: 'flex', flexDirection: 'column', justifyContent: 'center', position: 'relative', boxShadow: 'var(--shadow-glow)' }}>
                <div className="cap" style={{ position: 'absolute', top: 14, left: 18, color: 'oklch(0.85 0.1 295)' }}>{flipped ? 'Answer' : 'Question'}</div>
                <div className="display" style={{ fontSize: 26, color: 'var(--ink)', lineHeight: 1.25 }}>{flipped ? card.a : card.q}</div>
                <div className="mono" style={{ position: 'absolute', bottom: 14, right: 18, color: 'var(--muted)', fontSize: 10.5 }}>click to {flipped ? 'see question' : 'reveal'}</div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                {[{ g: 'again', label: 'Again', tone: 'danger' }, { g: 'hard', label: 'Hard', tone: 'warn' }, { g: 'good', label: 'Good', tone: 'accent' }, { g: 'easy', label: 'Easy', tone: 'good' }].map((b) => (
                  <button key={b.g} onClick={() => grade(b.g)} disabled={!flipped} style={{ opacity: flipped ? 1 : 0.45, padding: 14, borderRadius: 10, background: 'var(--surface)', border: '1px solid var(--border)', cursor: flipped ? 'pointer' : 'not-allowed', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                    <Tag tone={b.tone}>{b.label}</Tag>
                    {/* FSRS gives this card's real next-due per grade */}
                    <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>{card.preview?.[b.g] ? `next in ${card.preview[b.g]}` : '·'}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Card style={{ padding: 16 }}>
            <SectionHead title="Your decks" subtitle={totalCards ? `${totalCards} card${totalCards === 1 ? '' : 's'} · ${total} due today` : 'No decks yet'} />
            {!decks || decks.length === 0 ? (
              <div style={{ padding: '12px 0', color: 'var(--muted)', fontSize: 13, lineHeight: 1.6 }}>
                Generate a deck from a course to get started.
              </div>
            ) : (
              decks.map((d, i) => (
                <div key={d.deck} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 0', borderTop: i === 0 ? 0 : '1px solid var(--border)' }}>
                  <div style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.deck}</div>
                  {d.due > 0
                    ? <span className="mono" style={{ fontSize: 11, color: 'var(--brand)', flexShrink: 0 }}>{d.due} due</span>
                    : <span className="mono" style={{ fontSize: 11, color: 'var(--faint)', flexShrink: 0 }}>{d.total}</span>}
                </div>
              ))
            )}
          </Card>
          <Card style={{ padding: 16 }}>
            <div style={{ fontSize: 12.5, color: 'var(--ink)', fontWeight: 600, marginBottom: 6 }}>How this works</div>
            <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.65 }}>
              Cards come from your courses' question banks and anything you miss on a graded quiz.
              Grade each recall <span style={{ color: 'var(--ink-2)' }}>Again → Easy</span> and the
              scheduler spaces the next review, frequent for shaky ones, rare for solid ones, so a
              few minutes a day keeps a course fresh through its assignments.
            </div>
          </Card>
        </div>
      </div>
    </PageScroll>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   SETTINGS
   ═══════════════════════════════════════════════════════════════════════════ */
/**
 * Use the Claude plan the learner already pays for. LearnOS runs the Claude
 * Code CLI (`claude -p`) on this machine with their sign-in, so there is no key
 * to paste. Anthropic manages the plan allowance and any usage credits.
 */
function ClaudePlanCard({ routeModels, setRouteModels, toast }) {
  const [status, setStatus] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [model, setModel] = React.useState('claude-code/sonnet');
  const check = React.useCallback((refresh) => {
    setStatus(null);
    API.get(`/ai/status${refresh ? '?refresh=1' : ''}`).then(setStatus).catch(() => setStatus({ claudeCode: { installed: false } }));
  }, []);
  React.useEffect(() => { check(false); }, [check]);

  const cc = status?.claudeCode;
  const inUse = Object.values(routeModels || {}).filter(m => String(m).startsWith('claude-code/')).length;
  const total = Object.keys(routeModels || {}).length;
  const useForAll = async () => {
    setBusy(true);
    try {
      await API.setAgentRoutingBulk(model);
      setRouteModels(Object.fromEntries(Object.keys(routeModels || {}).map(k => [k, model])));
      toast('Every agent now uses your Claude plan', 'success');
    } catch (e) {
      toast(e.message || 'Could not update the agents', 'error');
    } finally { setBusy(false); }
  };

  const state = !cc ? 'checking' : !cc.installed ? 'missing' : cc.loggedIn === false ? 'signed-out' : 'ready';
  return (
    <Card style={{ padding: 18, marginBottom: 14 }}>
      <SectionHead title="Claude subscription" subtitle="Use Claude Code with your existing sign-in. Calls use your plan allowance. If usage credits are enabled in Claude, additional usage can incur charges." />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid var(--border)' }}>
        <Tag tone={state === 'ready' ? 'good' : state === 'checking' ? 'neutral' : 'warn'}>
          {state === 'ready' ? `Claude Code ${cc.version || ''} signed in` : state === 'checking' ? 'Checking…' : state === 'missing' ? 'Claude Code not installed' : 'Claude Code is signed out'}
        </Tag>
        {state === 'ready' && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{inUse ? `${inUse} of ${total} agents use it` : 'Not used by any agent yet'}</span>}
        <Btn variant="ghost" size="sm" onClick={() => check(true)}>Check again</Btn>
      </div>
      {state === 'missing' && (
        <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.6 }}>
          Install it with <code>npm install -g @anthropic-ai/claude-code</code> (or see <a href="https://claude.com/claude-code" target="_blank" rel="noreferrer" style={{ color: 'var(--brand)' }}>claude.com/claude-code</a>), run <code>claude</code> once in a terminal to sign in, then press Check again.
        </div>
      )}
      {state === 'signed-out' && (
        <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.6 }}>Run <code>claude</code> in a terminal on this computer and sign in with your Claude account, then press Check again.</div>
      )}
      {state === 'ready' && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select value={model} onChange={e => setModel(e.target.value)} style={{ padding: '7px 10px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--ink)', fontSize: 13 }}>
            <option value="claude-code/sonnet">Sonnet (recommended)</option>
            <option value="claude-code/opus">Opus (best, uses your limits fastest)</option>
            <option value="claude-code/haiku">Haiku (fastest)</option>
          </select>
          <Btn variant="primary" size="sm" disabled={busy} onClick={useForAll}>{busy ? 'Saving…' : 'Use for every agent'}</Btn>
          <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>Or pick "Claude plan" per agent in the Agents tab. A full course build is about 60-90 calls.</span>
        </div>
      )}
    </Card>
  );
}

// Searchable picker over the full OpenRouter model catalog. Lets the user filter
// by id/name and pick any model, or type a custom slug that isn't listed.
// The model picker lives in components/ModelPicker.jsx so onboarding and
// Settings offer the same catalog. The copy that used to live here capped
// the list at 80 entries, which hid most of the ~340 models.

/**
 * Which model runs which agent.
 *
 * Seven agents, and almost everyone wants the same model behind all of them -
 * at least until they have a reason not to. Setting that one row at a time
 * meant seven searches through a 341-model catalog to express a single
 * decision. Select some agents (or none, meaning all), pick a model once,
 * apply.
 */
function AgentRouting({ models, routeModels, setRouteModels, toast }) {
  const codes = React.useMemo(() => Object.keys(AGENTS), []);
  const [picked, setPicked] = React.useState(() => new Set());
  const [bulkModel, setBulkModel] = React.useState('');
  const [applying, setApplying] = React.useState(false);

  const modelOf = (code) => routeModels[code] || 'anthropic/claude-haiku-4.5';
  const distinct = React.useMemo(() => new Set(codes.map(modelOf)), [codes, routeModels]);
  const targets = picked.size ? [...picked] : codes;

  const toggle = (code) => setPicked(prev => {
    const next = new Set(prev);
    next.has(code) ? next.delete(code) : next.add(code);
    return next;
  });

  const apply = async () => {
    if (!bulkModel) { toast('Pick a model to apply first', 'error'); return; }
    setApplying(true);
    try {
      // One transaction rather than seven requests, half-applied routing is
      // worse than none.
      const r = await API.setAgentRoutingBulk(bulkModel, picked.size ? [...picked] : undefined);
      setRouteModels(prev => {
        const next = { ...prev };
        for (const c of (r.agents || targets)) next[c] = bulkModel;
        return next;
      });
      toast(`${r.updated ?? targets.length} agent${(r.updated ?? targets.length) === 1 ? '' : 's'} → ${bulkModel}`, 'success');
      setPicked(new Set());
    } catch (e) {
      toast(e.message || 'Could not apply', 'error');
    } finally { setApplying(false); }
  };

  const box = (checked, onClick, label) => (
    <button type="button" onClick={onClick} aria-label={label} aria-pressed={checked}
      style={{
        width: 16, height: 16, flexShrink: 0, borderRadius: 4, cursor: 'pointer', padding: 0,
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        background: checked ? 'var(--brand)' : 'transparent',
        border: `1px solid ${checked ? 'var(--brand)' : 'var(--border-strong, var(--border))'}`,
        color: '#fff', fontSize: 10, lineHeight: 1,
        transition: 'background var(--dur-fast), border-color var(--dur-fast)',
      }}>
      {checked ? '✓' : ''}
    </button>
  );

  const allPicked = picked.size === codes.length;

  return (
    <Card style={{ padding: 18 }}>
      <SectionHead
        title="Agent routing"
        subtitle={distinct.size === 1
          ? `All ${codes.length} agents are on ${[...distinct][0]}.`
          : `${distinct.size} different models across ${codes.length} agents.`}
      />

      {/* Batch bar */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        padding: '12px 13px', marginTop: 12, borderRadius: 10,
        background: 'var(--surface)', border: `1px solid ${picked.size ? 'var(--accent-line)' : 'var(--border)'}`,
        transition: 'border-color var(--dur) var(--ease)',
      }}>
        <span style={{ fontSize: 12.5, color: 'var(--ink-2)', flexShrink: 0 }}>
          {picked.size ? `Set ${picked.size} selected agent${picked.size === 1 ? '' : 's'} to` : `Set all ${codes.length} agents to`}
        </span>
        <div style={{ flex: '1 1 260px', minWidth: 200 }}>
          <ModelPicker value={bulkModel} models={models} onChange={setBulkModel} />
        </div>
        <Btn variant="primary" size="sm" disabled={!bulkModel || applying} onClick={apply}>
          {applying ? 'Applying…' : `Apply to ${targets.length}`}
        </Btn>
        {picked.size > 0 && (
          <Btn variant="ghost" size="sm" onClick={() => setPicked(new Set())}>Clear</Btn>
        )}
      </div>

      {/* Select-all header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 0 8px', marginTop: 6 }}>
        {box(allPicked, () => setPicked(allPicked ? new Set() : new Set(codes)), 'Select all agents')}
        <span className="cap" style={{ fontSize: 10 }}>
          {picked.size ? `${picked.size} of ${codes.length} selected` : 'Select agents'}
        </span>
      </div>

      {codes.map(code => {
        const a = AGENTS[code];
        const on = picked.has(code);
        return (
          <div key={code} style={{
            display: 'grid', gridTemplateColumns: '26px 168px 1fr 250px', gap: 12, alignItems: 'center',
            padding: '10px 0', borderTop: '1px solid var(--border)',
            background: on ? 'var(--accent-soft)' : 'transparent',
            transition: 'background var(--dur-fast)',
          }}>
            {box(on, () => toggle(code), `Select ${a.name}`)}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <AgentChip code={code} size={26} glow={false} />
              <span style={{ fontSize: 13, color: 'var(--ink)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
            </div>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.short}</div>
            <ModelPicker
              value={modelOf(code)}
              models={models}
              onChange={async (model) => {
                setRouteModels(prev => ({ ...prev, [code]: model }));
                await API.patchAgentRouting(code, { model }).catch(() => {});
                toast(`${a.name} → ${model}`, 'success');
              }}
            />
          </div>
        );
      })}
    </Card>
  );
}

export function Settings() {
  const { add: toast } = useToast();
  // Deep-linked tabs may name a tab that no longer exists (or 'keys' from an
  // older link), fall back to API keys rather than rendering nothing.
  const VALID_TABS = ['account', 'api', 'agents', 'data'];
  const [activeTab, setActiveTab] = React.useState(() => {
    const t = localStorage.getItem('settings_tab');
    return VALID_TABS.includes(t) ? t : 'api';
  });
  React.useEffect(() => { localStorage.removeItem('settings_tab'); }, []);

  const { data: apiKeysData, loading: loadingKeys, reload: reloadKeys } = useApi(() => API.getApiKeys());
  const { data: profileData  } = useApi(() => API.getUserProfile());
  const { data: routingData  } = useApi(() => API.getAgentRouting());
  const { data: models       } = useApi(() => API.getModels());

  const [showAddKey, setShowAddKey] = React.useState(null);
  const [newKey, setNewKey]         = React.useState('');
  const [newModel, setNewModel]     = React.useState('anthropic/claude-haiku-4.5');
  const [routeModels, setRouteModels] = React.useState({});
  React.useEffect(() => {
    if (routingData) {
      const m = {};
      for (const r of routingData) m[r.agent_code] = r.model;
      setRouteModels(m);
    }
  }, [routingData]);
  const tabs = [
    { id: 'account',  label: 'Account',    icon: I.user },
    { id: 'api',      label: 'API keys',   icon: I.api },
    { id: 'agents',   label: 'Agents',     icon: I.spark },
    { id: 'data',     label: 'Data',       icon: I.layers },
  ];

  const handleAddKey = async (provider) => {
    if (!newKey.trim()) { toast('Please enter an API key', 'error'); return; }
    await API.createApiKey({ provider, encrypted_key: newKey, model: newModel, is_active: 1 }).catch(() => {});
    setNewKey(''); setNewModel('anthropic/claude-haiku-4.5'); setShowAddKey(null);
    toast(`${provider} API key added`, 'success');
    reloadKeys();
  };

  const handleRemoveKey = async (id, provider) => {
    await API.deleteApiKey(id).catch(() => {});
    toast(`${provider} API key removed`, 'info');
    reloadKeys();
  };

  const handleSaveAccount = async () => {
    const nameInput   = document.getElementById('settings-name');
    const bioInput    = document.getElementById('settings-bio');
    const avatarInput = document.getElementById('settings-avatar');
    const linksInput  = document.getElementById('settings-links');
    const name       = nameInput?.value?.trim()   ?? '';
    const bio        = bioInput?.value           ?? '';
    const avatar_url = avatarInput?.value?.trim() || null;
    let links_json = [];
    const raw = (linksInput?.value || '').trim();
    if (raw) {
      links_json = raw.split('\n').map(line => {
        const [label, url] = line.split('|').map(s => (s || '').trim());
        if (!url) return null;
        return { label: label || url, url };
      }).filter(Boolean);
    }
    try {
      await API.patchUserProfile({ name, bio, avatar_url, links_json });
      toast('Account settings saved!', 'success');
    } catch (e) {
      toast(e.message || 'Failed to save changes', 'error');
    }
  };

  const handleAvatarUpload = async (file) => {
    if (!file) return;
    try {
      const r = await API.uploadFile(file);
      if (r && r.url) {
        const input = document.getElementById('settings-avatar');
        if (input) input.value = r.url;
        await API.patchUserProfile({ avatar_url: r.url });
        toast('Avatar uploaded!', 'success');
      } else {
        toast('Upload failed', 'error');
      }
    } catch (e) {
      toast(e.message || 'Upload failed', 'error');
    }
  };

  const renderTabContent = () => {
    switch (activeTab) {
      case 'account': {
        const linksDefault = (() => {
          try {
            const arr = profileData?.links_json ? (typeof profileData.links_json === 'string' ? JSON.parse(profileData.links_json) : profileData.links_json) : [];
            return Array.isArray(arr) ? arr.map(l => `${l.label || ''} | ${l.url || ''}`).join('\n') : '';
          } catch { return ''; }
        })();
        return (
          <Card style={{ padding: 18 }}>
            <SectionHead title="Account Information" />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div><label className="cap" style={{ display: 'block', marginBottom: 6 }}>Display Name</label><input id="settings-name" defaultValue={profileData?.name || ''} style={{ width: '100%', padding: '8px 12px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--ink)', fontSize: 13 }} /></div>
              <div><label className="cap" style={{ display: 'block', marginBottom: 6 }}>Email</label><input defaultValue={profileData?.email || ''} disabled style={{ width: '100%', padding: '8px 12px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--muted)', fontSize: 13 }} /></div>
            </div>
            <div style={{ marginTop: 16 }}>
              <label className="cap" style={{ display: 'block', marginBottom: 6 }}>Avatar</label>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                {profileData?.avatar_url && (
                  <img src={profileData.avatar_url} alt="avatar" style={{ width: 48, height: 48, borderRadius: 999, objectFit: 'cover', border: '1px solid var(--border)' }} />
                )}
                <input id="settings-avatar" defaultValue={profileData?.avatar_url || ''} placeholder="https://… or /uploads/…" style={{ flex: 1, padding: '8px 12px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--ink)', fontSize: 13 }} />
                <label style={{ padding: '8px 12px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12, cursor: 'pointer', color: 'var(--ink-2)' }}>
                  Upload
                  <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => handleAvatarUpload(e.target.files?.[0])} />
                </label>
              </div>
            </div>
            <div style={{ marginTop: 16 }}>
              <label className="cap" style={{ display: 'block', marginBottom: 6 }}>Bio</label>
              <textarea id="settings-bio" defaultValue={profileData?.bio || ''} maxLength={500} rows={3} placeholder="A short bio shown on your profile (max 500 chars)" style={{ width: '100%', padding: '8px 12px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--ink)', fontSize: 13, resize: 'vertical', fontFamily: 'inherit' }} />
            </div>
            <div style={{ marginTop: 16 }}>
              <label className="cap" style={{ display: 'block', marginBottom: 6 }}>Links <span style={{ textTransform: 'none', color: 'var(--muted)', fontWeight: 400 }}>(one per line: <code>Label | https://url</code>)</span></label>
              <textarea id="settings-links" defaultValue={linksDefault} rows={3} placeholder={'GitHub | https://github.com/you\nTwitter | https://x.com/you'} style={{ width: '100%', padding: '8px 12px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--ink)', fontSize: 13, resize: 'vertical', fontFamily: 'var(--font-mono)' }} />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <Btn variant="primary" size="md" onClick={handleSaveAccount}>Save Changes</Btn>
            </div>
          </Card>
        );
      }
      case 'api':
        return (
          <>
          <ClaudePlanCard routeModels={routeModels} setRouteModels={setRouteModels} toast={toast} />
          <Card style={{ padding: 18 }}>
            <SectionHead title="OpenRouter API key" subtitle="LearnOS uses OpenRouter, one key unlocks every model. Stored encrypted, used only for AI calls." />
            {loadingKeys ? (
              <div style={{ padding: 24, color: 'var(--muted)' }}>Loading keys…</div>
            ) : (
              <>
                {(apiKeysData || []).map(k => (
                  <div key={k.id} style={{ display: 'grid', gridTemplateColumns: '120px 1fr 1fr 100px', gap: 14, padding: '12px 0', alignItems: 'center', borderTop: '1px solid var(--border)' }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>{k.provider}</div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>{k.encrypted_key}</div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--muted)' }}>{k.model}</div>
                    <div style={{ textAlign: 'right' }}>
                      <Tag tone={k.is_active ? 'good' : 'neutral'}>{k.is_active ? 'active' : 'inactive'}</Tag>
                      <Btn variant="ghost" size="sm" onClick={() => handleRemoveKey(k.id, k.provider)} style={{ marginLeft: 4 }}>Remove</Btn>
                    </div>
                  </div>
                ))}
                {/* Add new key inline */}
                {showAddKey ? (
                  <div style={{ marginTop: 14, padding: 14, background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--border)' }}>
                    <div className="cap" style={{ marginBottom: 8 }}>Add OpenRouter key</div>
                    <div style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>
                      <span style={{ fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap' }}>Default model</span>
                      <ModelPicker value={newModel} onChange={setNewModel} models={models} />
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input value={newKey} onChange={e => setNewKey(e.target.value)} placeholder="sk-or-v1-…" style={{ flex: 1, padding: '8px 12px', background: 'var(--bg-window)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--ink)', fontSize: 13 }} />
                      <Btn variant="primary" size="sm" onClick={() => handleAddKey('openrouter')}>Save</Btn>
                      <Btn variant="ghost" size="sm" onClick={() => { setShowAddKey(null); setNewKey(''); }}>Cancel</Btn>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 8 }}>
                      Get a key at <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer" style={{ color: 'var(--brand)' }}>openrouter.ai/keys</a> · browse models at <a href="https://openrouter.ai/models" target="_blank" rel="noreferrer" style={{ color: 'var(--brand)' }}>openrouter.ai/models</a>
                    </div>
                  </div>
                ) : (
                  <Btn variant="outline" size="md" style={{ marginTop: 14 }} onClick={() => setShowAddKey('openrouter')}>Add OpenRouter key</Btn>
                )}
              </>
            )}
            <div style={{ marginTop: 14, padding: 12, background: 'oklch(0.78 0.16 75 / 0.10)', borderRadius: 8, border: '1px solid oklch(0.78 0.16 75 / 0.3)', display: 'flex', gap: 10 }}>
              <span style={{ color: 'var(--warn)' }}>{I.shield}</span>
              <div style={{ fontSize: 12, color: 'var(--ink-2)', lineHeight: 1.5 }}>Keys are stored encrypted in the database and used only for AI calls. You can also set <code>OPENROUTER_API_KEY</code> on the server instead.</div>
            </div>
          </Card>
          </>
        );
      case 'agents':
        return <AgentRouting models={models} routeModels={routeModels} setRouteModels={setRouteModels} toast={toast} />;
      case 'data':
        return (
          <Card style={{ padding: 18 }}>
            <SectionHead title="Data" />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderTop: '1px solid var(--border)' }}>
                <div><div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>Export all data</div><div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>Download a complete backup</div></div>
                <Btn variant="outline" icon={I.download} onClick={async () => {
                  try {
                    const [profile, settings, keys, routing, agents] = await Promise.all([
                      API.getUserProfile().catch(() => ({})),
                      API.getUserSettings().catch(() => ({})),
                      API.getApiKeys().catch(() => []),
                      API.getAgentRouting().catch(() => []),
                      API.getAgents().catch(() => []),
                    ]);
                    const data = { profile, settings, api_keys: keys, agent_routing: routing, agents, exported_at: new Date().toISOString() };
                    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                    const url = URL.createObjectURL(blob); const a = document.createElement('a');
                    a.href = url; a.download = 'learnos-data-export.json'; a.click(); URL.revokeObjectURL(url);
                    toast('Data exported', 'success');
                  } catch { toast('Export failed', 'error'); }
                }}>Export</Btn>
              </div>
            </div>
          </Card>
        );
      default:
        return null;
    }
  };

  return (
    <PageScroll>
      <PageHeader eyebrow="Account & preferences" title="Settings" subtitle="Manage your account, API keys, and appearance." />
      <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 16 }}>
        <Card pad={false} style={{ padding: 6, height: 'fit-content' }}>
          {tabs.map(s => (
            <button key={s.id} onClick={() => setActiveTab(s.id)} style={{
              display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '8px 10px', border: 0,
              background: activeTab === s.id ? 'var(--accent-soft)' : 'transparent',
              color: activeTab === s.id ? 'var(--brand-ink)' : 'var(--ink-2)',
              borderRadius: 6, fontFamily: 'var(--font-body)', fontSize: 12.5, fontWeight: 500, cursor: 'pointer', textAlign: 'left',
            }}>
              <span style={{ width: 16, display: 'inline-flex' }}>{React.cloneElement(s.icon, { size: 14 })}</span>
              {s.label}
            </button>
          ))}
        </Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {renderTabContent()}
        </div>
      </div>
    </PageScroll>
  );
}

/* ── Feedback modal ────────────────────────────────────────────────────────── */

function CreateAssignmentModal({ onCreated }) {
  const { add: toast } = useToast();
  const { close: closeModal } = useModal();
  const [title, setTitle] = React.useState('');
  const [course, setCourse] = React.useState('');
  const [kind, setKind] = React.useState('homework');
  const [priority, setPriority] = React.useState('med');
  const [minutes, setMinutes] = React.useState(60);
  const [description, setDescription] = React.useState('');
  const [tasks, setTasks] = React.useState(['']);
  const [due, setDue] = React.useState(() => new Date(Date.now() + 7*86400000).toISOString().split('T')[0]);
  const [creating, setCreating] = React.useState(false);
  const inp = { width: '100%', padding: '8px 12px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--ink)', fontSize: 13 };

  const create = async () => {
    if (!title.trim() || !course.trim()) { toast('Title and course are required', 'error'); return; }
    setCreating(true);
    try {
      await API.createAssignment({
        title: title.trim(), course: course.trim(), kind, priority,
        estimated_minutes: Number(minutes) || 60,
        description: description.trim() || null,
        tasks: tasks.map(t => t.trim()).filter(Boolean),
        due_date: due || null,
      });
      closeModal(); onCreated && onCreated();
    } catch (e) { toast('Could not create assignment', 'error'); }
    finally { setCreating(false); }
  };

  return (
    <div>
      <h3 className="display" style={{ fontSize: 22, marginBottom: 6 }}>Create assignment</h3>
      <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 18 }}>Build a project, quiz, or homework manually, useful when you want full control over the tasks.</p>
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10, marginBottom: 10 }}>
        <div><div className="cap" style={{ marginBottom: 4 }}>Title</div><input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Implement softmax from scratch" style={inp} /></div>
        <div><div className="cap" style={{ marginBottom: 4 }}>Course</div><input value={course} onChange={e => setCourse(e.target.value)} placeholder="e.g. Deep Learning" style={inp} /></div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 10, marginBottom: 10 }}>
        <div><div className="cap" style={{ marginBottom: 4 }}>Kind</div><select value={kind} onChange={e => setKind(e.target.value)} style={inp}>{['homework','coding','project','quiz','analysis'].map(k => <option key={k} value={k}>{k}</option>)}</select></div>
        <div><div className="cap" style={{ marginBottom: 4 }}>Priority</div><select value={priority} onChange={e => setPriority(e.target.value)} style={inp}>{['low','med','high'].map(k => <option key={k} value={k}>{k}</option>)}</select></div>
        <div><div className="cap" style={{ marginBottom: 4 }}>Minutes</div><input type="number" value={minutes} onChange={e => setMinutes(e.target.value)} style={inp} /></div>
        <div><div className="cap" style={{ marginBottom: 4 }}>Due</div><input type="date" value={due} onChange={e => setDue(e.target.value)} style={inp} /></div>
      </div>
      <div style={{ marginBottom: 10 }}>
        <div className="cap" style={{ marginBottom: 4 }}>Description</div>
        <textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="What is the learner producing? Why does it matter?" style={{ ...inp, minHeight: 80, fontFamily: 'inherit', resize: 'vertical' }} />
      </div>
      <div style={{ marginBottom: 14 }}>
        <div className="cap" style={{ marginBottom: 4 }}>Tasks (checklist)</div>
        {tasks.map((t, i) => (
          <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
            <input value={t} onChange={e => setTasks(tasks.map((x, j) => j === i ? e.target.value : x))} placeholder={`Step ${i + 1}`} style={inp} />
            <button onClick={() => setTasks(tasks.length > 1 ? tasks.filter((_, j) => j !== i) : tasks)} style={{ padding: '0 10px', background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--muted)', cursor: 'pointer' }}>×</button>
          </div>
        ))}
        <button onClick={() => setTasks([...tasks, ''])} style={{ fontSize: 12, padding: '6px 10px', background: 'var(--surface-2)', border: '1px dashed var(--border)', borderRadius: 6, color: 'var(--ink-2)', cursor: 'pointer' }}>+ Add task</button>
      </div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Btn variant="outline" onClick={closeModal}>Cancel</Btn>
        <Btn variant="primary" onClick={create} disabled={creating}>{creating ? 'Creating…' : 'Create assignment'}</Btn>
      </div>
    </div>
  );
}

/**
 * Turn a course (or one of its modules) into a spaced-review deck in one click.
 * This is the intended way to fill review, the manual card editor is the
 * fallback for anything the course didn't cover.
 */
function GenerateDeckModal({ onDone }) {
  const { add: toast } = useToast();
  const { data: courses } = useApi(() => API.getCourses());
  const [slug, setSlug] = React.useState('');
  const [moduleId, setModuleId] = React.useState('');
  const [mods, setMods] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const list = courses || [];

  // Load the chosen course's modules so review can be scoped to one (e.g. right
  // before that module's assignment) rather than the whole course.
  React.useEffect(() => {
    setModuleId(''); setMods(null);
    if (!slug) return;
    let alive = true;
    API.getCourseModules(slug).then(m => { if (alive) setMods(m || []); }).catch(() => { if (alive) setMods([]); });
    return () => { alive = false; };
  }, [slug]);

  const inp = { width: '100%', padding: '9px 12px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--ink)', fontSize: 13 };

  const go = async () => {
    if (!slug) { toast('Pick a course first', 'error'); return; }
    setBusy(true);
    try {
      const r = await API.generateFlashcards(slug, moduleId || undefined);
      if (r.created > 0) toast(`Added ${r.created} review card${r.created === 1 ? '' : 's'} to "${r.deck}"`, 'success');
      else if (r.totalQuestions === 0) toast('That course has no questions to turn into cards yet, build or enrich it first.', 'info');
      else toast('Those cards are already in your deck.', 'info');
      onDone && onDone();
    } catch (e) { toast(e.message || 'Could not generate cards', 'error'); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ minWidth: 460, maxWidth: 520 }}>
      <h3 className="display" style={{ fontSize: 22, marginBottom: 6 }}>Generate review cards</h3>
      <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 16, lineHeight: 1.6 }}>
        Every graded question in the course becomes a recall card, the question on the front, the
        answer and why it's right on the back. Review a whole course, or just the module whose
        assignment is coming up.
      </div>
      {list.length === 0 ? (
        <div style={{ fontSize: 13, color: 'var(--muted)', padding: '8px 0 4px' }}>
          You don't have any courses yet. Generate or import a course first, then come back to build a deck from it.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="cap" style={{ display: 'block', marginBottom: 4 }}>Course</label>
            <select value={slug} onChange={e => setSlug(e.target.value)} style={inp}>
              <option value="">Choose a course…</option>
              {list.map(c => <option key={c.slug} value={c.slug}>{c.title}</option>)}
            </select>
          </div>
          {slug && (
            <div>
              <label className="cap" style={{ display: 'block', marginBottom: 4 }}>Scope</label>
              <select value={moduleId} onChange={e => setModuleId(e.target.value)} style={inp} disabled={!mods}>
                <option value="">Whole course</option>
                {(mods || []).map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
            <Btn variant="primary" disabled={!slug || busy} onClick={go}>{busy ? 'Generating…' : 'Generate deck'}</Btn>
          </div>
        </div>
      )}
    </div>
  );
}

function CreateCardsModal({ onCreated }) {
  // This component referenced `toast` in its catch block without ever calling
  // useToast(), so any failed card creation threw ReferenceError and the user
  // saw nothing happen at all.
  const { add: toast } = useToast();
  const [deck, setDeck] = React.useState('General');
  const [cards, setCards] = React.useState([{ q: '', a: '' }]);
  const [creating, setCreating] = React.useState(false);
  const inp = { width: '100%', padding: '8px 12px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--ink)', fontSize: 13 };
  const addCard = () => setCards([...cards, { q: '', a: '' }]);
  const removeCard = (i) => setCards(cards.filter((_, j) => j !== i));
  const updateCard = (i, field, val) => { const nc = [...cards]; nc[i] = { ...nc[i], [field]: val }; setCards(nc); };
  return (
    <div style={{ minWidth: 480 }}>
      <h3 className="display" style={{ fontSize: 22, marginBottom: 6 }}>Create flashcards</h3>
      <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 16 }}>Add cards to your spaced repetition deck.</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div><label className="cap" style={{ display:'block', marginBottom:4 }}>Deck</label><input value={deck} onChange={e => setDeck(e.target.value)} placeholder="e.g. ML · Bias–Variance" style={inp} /></div>
        {cards.map((c, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8, alignItems: 'end' }}>
            <div><label className="cap" style={{ display:'block', marginBottom:4 }}>Question</label><input value={c.q} onChange={e => updateCard(i, 'q', e.target.value)} placeholder="Question..." style={inp} /></div>
            <div><label className="cap" style={{ display:'block', marginBottom:4 }}>Answer</label><input value={c.a} onChange={e => updateCard(i, 'a', e.target.value)} placeholder="Answer..." style={inp} /></div>
            {cards.length > 1 && <Btn variant="ghost" size="sm" onClick={() => removeCard(i)} style={{ marginBottom: 2 }}>✕</Btn>}
          </div>
        ))}
        <Btn variant="outline" size="sm" onClick={addCard}>+ Add card</Btn>
        <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
          <Btn variant="primary" disabled={!deck.trim() || cards.every(c => !c.q.trim())} onClick={async () => {
            setCreating(true);
            try {
              for (const c of cards) {
                if (c.q.trim() && c.a.trim()) {
                  await API.createFlashcard({ deck: deck.trim(), front: c.q.trim(), back: c.a.trim() });
                }
              }
              onCreated();
            } catch { toast('Could not create cards', 'error'); } finally { setCreating(false); }
          }}>{creating ? 'Creating...' : 'Create cards'}</Btn>
        </div>
      </div>
    </div>
  );
}
