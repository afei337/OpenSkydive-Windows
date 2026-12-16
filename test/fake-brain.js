// In-process fake brains for agent tests (no network). A reply is { text?, calls? } or a function
// of the request returning one (sync or async). Requests are kept as JSON copies, the way a real
// brain would send them.
export const tc = (id, name, args) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

export class ScriptBrain {
  constructor(replies, name = "fake") {
    this.replies = replies;
    this.name = name;
    this.requests = [];
  }

  async turn({ messages, tools, signal, onToolCall }) {
    const req = JSON.parse(JSON.stringify({ messages, tools: tools?.map((t) => t.function.name) }));
    this.requests.push(req);
    const r = this.replies[Math.min(this.requests.length - 1, this.replies.length - 1)];
    const spec = typeof r === "function" ? await r(req, signal) : r;
    if (signal?.aborted) throw signal.reason;
    for (const c of spec.calls ?? []) onToolCall?.(c);
    return { text: spec.text ?? "", toolCalls: spec.calls ?? [], ms: 1, firstTokenMs: 1 };
  }
}

// A promise with its resolve function, to hold a fake call open.
export function gate() {
  let open;
  const p = new Promise((ok) => { open = ok; });
  return { p, open };
}
