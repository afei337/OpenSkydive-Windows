// After a checkout, watch the order until it is paid (docs/account.md "Payment"), the way Mars CRM's pay sheet
// does: poll `GET /api/openskydive/orders/<order_no>`, whose read also settles an order Stripe already reports
// paid. A paid answer carries the account, so the plan and its hosted models switch on at once, with no Refresh.
// The order survives a service restart (it sits in account.json) and is dropped when paid, expired or unknown.

const FAST_MS = 3000; // the first FAST_FOR_MS after checkout, while the buyer is likely on the payment page
const FAST_FOR_MS = 10 * 60_000;
const SLOW_MS = 15_000;
export const WATCH_FOR_MS = 65 * 60_000; // Checkout lives 60 minutes; a little longer covers a late settlement
const PAID_SHOWN_MS = 10 * 60_000; // how long status() reports the payment, for the app's confirmation

export class OrderWatch {
  // account: the Account (store, api, applyProvider, log, now); deps (tests): {setTimeout, clearTimeout, fastMs, slowMs}.
  constructor(account, deps = {}) {
    this.account = account;
    this.set = deps.setTimeout ?? setTimeout;
    this.clear = deps.clearTimeout ?? clearTimeout;
    this.fastMs = deps.fastMs ?? FAST_MS;
    this.slowMs = deps.slowMs ?? SLOW_MS;
    this.timer = null;
  }

  // Starts watching a fresh checkout's order.
  watch(orderNo, plan) {
    if (!orderNo) return;
    this.account.store.update({ pending_order: { order_no: orderNo, plan: plan ?? null, at: this.account.now() } });
    this.schedule(0);
  }

  // Resumes a watch the service was restarted in the middle of.
  resume() {
    const p = this.account.store.load().pending_order;
    if (!p) return;
    if (this.account.now() - p.at > WATCH_FOR_MS) return this.drop("order watch expired");
    this.schedule(0);
  }

  stop() { if (this.timer) this.clear(this.timer); this.timer = null; }

  schedule(ms) {
    this.stop();
    this.timer = this.set(() => { this.timer = null; this.poll().catch((e) => this.account.log(`account: order poll failed: ${e.message}`)); }, ms);
    this.timer?.unref?.();
  }

  drop(why) {
    this.stop();
    this.account.store.update({ pending_order: null });
    this.account.log(`account: ${why}`);
  }

  async poll() {
    const s = this.account.store.load();
    const p = s.pending_order;
    if (!p || !s.token) return this.stop();
    const age = this.account.now() - p.at;
    if (age > WATCH_FOR_MS) return this.drop(`order ${p.order_no} not paid in time`);
    let r;
    try {
      r = await this.account.api.call("GET", `/api/openskydive/orders/${encodeURIComponent(p.order_no)}`, { token: s.token, timeoutMs: 15000 });
    } catch (e) {
      if (e.status === 404) return this.drop(`order ${p.order_no} unknown`);
      if (e.status === 401) return this.account.forget("token refused");
      return this.schedule(age < FAST_FOR_MS ? this.fastMs : this.slowMs); // offline or 5xx: try again
    }
    const status = r.order?.status;
    if (status === "paid") {
      this.account.store.update({ account: r.account ?? s.account, pending_order: null, paid_order: { order_no: p.order_no, plan: r.order.plan, at: this.account.now() } });
      this.account.applyProvider();
      this.account.log(`account: order ${p.order_no} paid, plan ${r.order.plan} active`);
      return;
    }
    if (status === "expired") return this.drop(`order ${p.order_no} expired unpaid`);
    this.schedule(age < FAST_FOR_MS ? this.fastMs : this.slowMs);
  }

  // What status() reports: the order being watched, and a payment that landed in the last few minutes.
  view() {
    const s = this.account.store.load();
    const paid = s.paid_order && this.account.now() - s.paid_order.at < PAID_SHOWN_MS ? s.paid_order : null;
    return {
      pending_order: s.pending_order ? { order_no: s.pending_order.order_no, plan: s.pending_order.plan } : null,
      paid_order: paid ? { order_no: paid.order_no, plan: paid.plan } : null,
    };
  }
}
