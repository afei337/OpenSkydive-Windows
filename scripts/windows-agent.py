"""Send one natural-language instruction to a running OpenSkydive service."""

import argparse
import json
import sys
import time
import urllib.request


def main() -> int:
    parser = argparse.ArgumentParser(description="Run one instruction on OpenSkydive (Windows)")
    parser.add_argument("instruction", help="natural-language instruction")
    parser.add_argument("--max-turns", type=int, default=20)
    parser.add_argument("--timeout", type=int, default=180)
    parser.add_argument("--base", default="http://127.0.0.1:18790")
    args = parser.parse_args()

    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    body = json.dumps({"instruction": args.instruction, "max_turns": args.max_turns}).encode("utf-8")
    request = urllib.request.Request(
        args.base + "/agent",
        data=body,
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        run_id = json.load(response)["run_id"]
    print(f"run_id: {run_id}", flush=True)

    deadline = time.time() + args.timeout
    final = None
    with urllib.request.urlopen(f"{args.base}/events?run_id={run_id}", timeout=args.timeout + 10) as response:
        while time.time() < deadline:
            raw = response.readline()
            if not raw:
                break
            line = raw.decode("utf-8", "replace").strip()
            if not line.startswith("data:"):
                continue
            event = json.loads(line[5:].strip())
            kind = event.get("type")
            if kind == "tool":
                print(f"tool: {event.get('name')} {event.get('state')}", flush=True)
            elif kind == "status" and event.get("state") in {"planning", "done", "error", "stopped"}:
                message = event.get("message", "")
                print(f"status: {event.get('state')} {message}".rstrip(), flush=True)
            elif kind == "final":
                final = event
                break

    if final is None:
        print("No final event before timeout.")
        return 2
    print(f"ok: {final.get('ok')}")
    print(f"turns: {final.get('turns')} tool_calls: {final.get('tool_calls')} ms: {final.get('ms')}")
    print("answer:")
    print(final.get("text", ""))
    return 0 if final.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
