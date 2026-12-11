// The assignment panel owns the timer and any request already in flight.
export function assignmentGradingFailure(result) {
  if (result?.status !== 'failed') return null;
  return result.submission?.feedback_md?.trim() || 'Grading failed. You can retry your submission.';
}

export function pollAssignmentGrade(read, onResult, onTimeout, { interval = 3000, timeout = 240_000, onAccessLost } = {}) {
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
    } catch (error) {
      if (active && onAccessLost && (error?.status === 401 || error?.status === 403)) {
        stop();
        onAccessLost(new Error('You no longer have access to this grade. Sign in and reopen the assignment.'));
        return;
      }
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
  return new Promise((resolve, reject) => {
    pollAssignmentGrade(read, resolve, () => resolve(null), {
      interval: 2000, timeout, onAccessLost: reject,
    });
  });
}
