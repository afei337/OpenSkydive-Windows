// Request lanes for the Runtime. Requests on different apps (lane keys) run at the same time. On
// one app, shared requests (pointer-only plans: each gesture is atomic in the helper, so two
// agents' drags alternate gesture by gesture) run together, and any other request runs alone.
// An exclusive request (key null: drawing with the real mouse, a backend whose calls cannot
// overlap, a request that names no app) waits until every lane is idle and holds later requests
// back. Order is first come, first served: a request never overtakes an earlier one it conflicts with.
export class Lanes {
  constructor() {
    this.waiting = [];
    this.keys = new Map(); // running key -> {n, shared}
  }

  // key: the lane (a string), or null for an exclusive request. Settles with fn's result.
  run(key, fn, { shared = false } = {}) {
    return new Promise((resolve, reject) => {
      this.waiting.push({ key: key ?? null, shared: key != null && shared, fn, resolve, reject });
      this.pump();
    });
  }

  // What runs and what waits, for status and tests.
  snapshot() { return { running: [...this.keys.keys()], waiting: this.waiting.map((e) => e.key) }; }

  pump() {
    const held = new Set(); // keys of earlier waiting requests: later ones on them keep their turn
    const keep = [];
    for (const e of this.waiting) {
      if (this.keys.has(null) || held.has(null)) { keep.push(e); continue; }
      const r = this.keys.get(e.key);
      const free = e.key === null ? this.keys.size === 0 : !held.has(e.key) && (!r || (r.shared && e.shared));
      if (free) this.start(e);
      else { held.add(e.key); keep.push(e); }
    }
    this.waiting = keep;
  }

  // The lane is free again before the caller hears the result.
  start(e) {
    const r = this.keys.get(e.key);
    this.keys.set(e.key, { n: (r?.n ?? 0) + 1, shared: e.shared });
    const done = () => {
      const cur = this.keys.get(e.key);
      if (cur.n > 1) cur.n--;
      else this.keys.delete(e.key);
      this.pump();
    };
    Promise.resolve().then(e.fn).then((v) => { done(); e.resolve(v); }, (err) => { done(); e.reject(err); });
  }
}
