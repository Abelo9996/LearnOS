import { afterEach, expect, it, vi } from 'vitest';
import { pollAssignmentGrade } from '../src/pollAssignmentGrade.js';

afterEach(() => vi.useRealTimers());

it('ignores a passing result that arrives after leaving the assignment', async () => {
  vi.useFakeTimers();
  let finish;
  const read = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const onGrade = vi.fn();
  const stop = pollAssignmentGrade(read, onGrade, vi.fn());
  await vi.advanceTimersByTimeAsync(3000);
  stop();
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
