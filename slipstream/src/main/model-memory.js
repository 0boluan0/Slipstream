'use strict';

const followUpMs = 12000;

// A Mac can enter a warning state without notifying this process. Check
// only while a model is retained idle. Never wake the app after release.
function modelMemory(releaseIdle) {
  let notified = false, sample, deadline, check;
  function cancel() {
    clearTimeout(deadline);
    clearInterval(check);
    deadline = check = undefined;
  }
  function release() {
    cancel();
    releaseIdle();
  }
  function setMemoryPressure(active, read) {
    if (read) sample = read;
    notified = active;
    if (active) release();
  }
  function level() {
    if (notified) return 'critical';
    try { return sample?.(); } catch { return undefined; }
  }
  function idle(limit = 45000) {
    cancel();
    const initial = level();
    const delay = Math.min(limit, initial === 'critical' ? 1000 : initial === 'warning' ? followUpMs : limit);
    deadline = setTimeout(release, delay);
    deadline.unref?.();
    if (sample && delay > followUpMs) {
      const until = Date.now() + followUpMs;
      check = setInterval(() => {
        const current = level();
        if (current === 'critical' || (current === 'warning' && Date.now() >= until)) release();
      }, 6000);
      check.unref?.();
    }
  }
  return { setMemoryPressure, idle, cancel, urgent: () => level() === 'critical' };
}

module.exports = { modelMemory };
