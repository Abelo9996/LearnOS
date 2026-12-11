// The assignment panel owns the timer and any request already in flight.
export function assignmentGradingFailure(result) {
  if (result?.status !== 'failed') return null;
  return result.submission?.feedback_md?.trim() || 'Grading failed. You can retry your submission.';
}

export function pollAssignmentGrade(read, onResult, onTimeout) {
  const deadline = Date.now() + 240_000;
  let active = true;
  let timer = setTimeout(check, 3000);

  async function check() {
    let result;
    try {
      result = await read();
    } catch {
      // A transient network failure can recover on the next poll.
    }
    if (!active) return;
    if (result?.status === 'graded' || result?.status === 'failed') {
      onResult(result);
    } else if (Date.now() >= deadline) {
      onTimeout();
    } else {
      timer = setTimeout(check, 3000);
    }
  }

  return () => {
    active = false;
    clearTimeout(timer);
  };
}
