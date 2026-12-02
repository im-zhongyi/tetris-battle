// Worker timers keep firing when a tab is hidden, unlike requestAnimationFrame.
// A 1v1 match must keep running for a player who switches away.
setInterval(() => self.postMessage(0), 1000 / 30);
