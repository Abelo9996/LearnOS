import { afterEach, expect, it, vi } from 'vitest';
import { assignmentGradingFailure, pollAssignmentGrade, waitForAssignmentGrade } from '../src/pollAssignmentGrade.js';

afterEach(() => vi.useRealTimers());

it('ignores a passing result that arrives after leaving the assignment', async () => {
  vi.useFakeTimers();
  let finish;
  const read = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const onGrade = vi.fn();
  const stop = pollAssignmentGrade(read, onGrade, vi.fn());
  await vi.advanceTimersByTimeAsync(3000);
  stop();
  expect(read.mock.calls[0][0].aborted).toBe(true);
  finish({ status: 'graded', submission: { grade: 91 } });
  await vi.advanceTimersByTimeAsync(6000);
  expect(onGrade).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(1);
});

it('continues a pending assignment until the grade arrives once', async () => {
  vi.useFakeTimers();
  const grade = { status: 'graded', submission: { grade: 91 } };
  const read = vi.fn().mockResolvedValueOnce({ status: 'pending' }).mockResolvedValue(grade);
  const onGrade = vi.fn();
  pollAssignmentGrade(read, onGrade, vi.fn());
  await vi.advanceTimersByTimeAsync(12000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(onGrade).toHaveBeenCalledTimes(1);
  expect(onGrade).toHaveBeenCalledWith(grade);
});

it('keeps a retry message when a stored grading failure has no feedback', () => {
  const fallback = 'Grading failed. You can retry your submission.';
  expect(assignmentGradingFailure({ status: 'failed' })).toBe(fallback);
  expect(assignmentGradingFailure({ status: 'failed', submission: { feedback_md: '  ' } })).toBe(fallback);
  expect(assignmentGradingFailure({ status: 'failed', submission: { feedback_md: 'Queue unavailable' } })).toBe('Queue unavailable');
  expect(assignmentGradingFailure({ status: 'graded' })).toBeNull();
});

it('shows a timeout even when the grade request never returns', async () => {
  vi.useFakeTimers();
  let finish;
  const read = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const onGrade = vi.fn();
  const onTimeout = vi.fn();
  pollAssignmentGrade(read, onGrade, onTimeout);
  await vi.advanceTimersByTimeAsync(240_000);
  expect(onTimeout).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0][0].aborted).toBe(true);
  finish({ status: 'graded', submission: { grade: 91 } });
  await vi.advanceTimersByTimeAsync(6000);
  expect(onGrade).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(1);
});

it('unblocks the assignment screen when its grade request hangs', async () => {
  vi.useFakeTimers();
  const read = vi.fn(() => new Promise(() => {}));
  const outcome = waitForAssignmentGrade(read, 60_000);
  await vi.advanceTimersByTimeAsync(60_000);
  await expect(outcome).resolves.toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

it.each([401, 403])('stops grading polls when access is denied (%i)', async status => {
  vi.useFakeTimers();
  const read = vi.fn().mockRejectedValueOnce({ status: 503 }).mockRejectedValueOnce({ status });
  const outcome = waitForAssignmentGrade(read, 60_000);
  const denied = expect(outcome).rejects.toThrow('Sign in and reopen the assignment');
  await vi.advanceTimersByTimeAsync(60_000);
  await denied;
  expect(read).toHaveBeenCalledTimes(2);
});
