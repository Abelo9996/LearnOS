// The assignment panel owns the timer and any request already in flight.
export function assignmentGradingFailure(result) {
  if (result?.status !== 'failed') return null;
  return result.submission?.feedback_md?.trim() || 'Grading failed. You can retry your submission.';
}

export function pollAssignmentGrade(read, onResult, onTimeout, { interval = 3000, timeout = 240_000 } = {}) {
  const request = new AbortController();
  let active = true;
  let timer = setTimeout(check, interval);
  const deadline = setTimeout(() => {
    stop();
    onTimeout();
  }, timeout);

  async function check() {
    let result;
    try {
      result = await read(request.signal);
    } catch {
      // A transient network failure can recover on the next poll.
    }
    if (!active) return;
    if (result?.status === 'graded' || result?.status === 'failed') {
      stop();
      onResult(result);
    } else {
      timer = setTimeout(check, interval);
    }
  }

  function stop() {
    active = false;
    request.abort();
    clearTimeout(timer);
    clearTimeout(deadline);
  }

  return stop;
}

export function waitForAssignmentGrade(read, timeout) {
  return new Promise(resolve => {
    pollAssignmentGrade(read, resolve, () => resolve(null), { interval: 2000, timeout });
  });
}
