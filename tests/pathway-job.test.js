import { afterEach, expect, it, vi } from 'vitest';
import API from '../src/api.js';
import { generatePathway } from '../src/lib/generatePathway.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('shows a missing job immediately without starting another pathway', async () => {
  vi.useFakeTimers();
  vi.spyOn(API, 'planSpecialization').mockResolvedValue({ jobId: 'old-job' });
  const getJob = vi.spyOn(API, 'getJob').mockRejectedValue(
    Object.assign(new Error('Job not found'), { status: 404 })
  );
  const fallback = vi.spyOn(API, 'genRoadmap');
  const result = expect(generatePathway({ goal: 'Statistics' })).rejects.toThrow(
    'The generation job is no longer available. Start a new pathway.'
  );
  await vi.advanceTimersByTimeAsync(1000);
  await result;
  expect(getJob).toHaveBeenCalledTimes(1);
  expect(fallback).not.toHaveBeenCalled();
});

it('retries after a transient failure', async () => {
  vi.useFakeTimers();
  vi.spyOn(API, 'planSpecialization').mockResolvedValue({ jobId: 'current-job' });
  vi.spyOn(API, 'getJob')
    .mockRejectedValueOnce(Object.assign(new Error('Unavailable'), { status: 503 }))
    .mockResolvedValueOnce({ status: 'done', result: { roadmap_id: 'pathway', courses: 3 } });
  const result = generatePathway({ goal: 'Statistics' });
  await vi.advanceTimersByTimeAsync(2000);
  expect(await result).toMatchObject({ roadmapId: 'pathway', stages: 3 });
});


it.each([401, 403])('surfaces poll access failure %i without a second generation', async (status) => {
  vi.useFakeTimers();
  vi.spyOn(API, 'planSpecialization').mockResolvedValue({ jobId: 'current-job' });
  const getJob = vi.spyOn(API, 'getJob').mockRejectedValue(
    Object.assign(new Error('Access denied'), { status })
  );
  const fallback = vi.spyOn(API, 'genRoadmap');
  const result = expect(generatePathway({ goal: 'Statistics' })).rejects.toThrow(
    'You no longer have access to this generation job. Sign in and try again.'
  );
  await vi.advanceTimersByTimeAsync(1000);
  await result;
  expect(getJob).toHaveBeenCalledTimes(1);
  expect(fallback).not.toHaveBeenCalled();
});
