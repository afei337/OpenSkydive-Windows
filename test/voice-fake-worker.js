// A stand-in for src/voice/worker.js in tests: loads nothing, and for every stream reports how many
// samples it got as a partial, the total as a final at "done", in the worker's message shapes.
const counts = new Map();
process.on("message", (m) => {
  if (m.type === "load") return process.send({ type: "ready" });
  if (m.type === "open") return counts.set(m.sid, 0);
  if (m.type === "audio") {
    const n = (counts.get(m.sid) ?? 0) + m.samples.length;
    counts.set(m.sid, n);
    return process.send({ type: "result", sid: m.sid, text: `heard ${n}`, segment: 0, is_final: false, is_eof: false });
  }
  if (m.type === "done") return process.send({ type: "result", sid: m.sid, text: `heard ${counts.get(m.sid)}`, segment: 0, is_final: true, is_eof: true });
});
process.on("disconnect", () => process.exit(0));
