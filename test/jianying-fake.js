// A simulated 剪映 editor for the jianying step tests: the executor methods the steps use, over a
// model of the media panel, the time ruler, the playhead, the snapping switch and the clips.
// Coordinates are global screen points; the window starts at (100, 50).
import { encodePng } from "../src/executor/native/png.js";
import { PLUS_OFFSET, timecode } from "../src/jianying/geometry.js";
const [DX, DY] = PLUS_OFFSET;

export class FakeJianying {
  // cards: [{name, dur}]; applyIs: "plus" (the .apply element is the "+" button) or "card".
  constructor({ cards = [], applyIs = "card", pps = 13.825, x0 = 640, fps = 30, snapping = true, snapPt = 8 } = {}) {
    Object.assign(this, { applyIs, pps, x0, fps, snapping, snapPt });
    this.win = { x: 100, y: 50, width: 1280, height: 700 };
    this.snapAt = [1100, 400];
    this.rulerY = this.snapAt[1] + 25.6;
    this.cards = cards.map((c, i) => ({ ...c, thumb: [180 + 136 * (i % 4), 120 + 112 * Math.floor(i / 4)] }));
    this.clips = new Map(); // name -> {start, dur, track, cuts: [seconds]}
    this.cutAt = [700, 400];
    this.playhead = 0;
    this.selected = null;
    this.clicks = [];
    this.drags = 0;
  }

  apply(c) { return this.applyIs === "plus" ? [c.thumb[0] + DX, c.thumb[1] + DY] : c.thumb; }
  label(name) { return `${/\.wav$/.test(name) ? "MTLSAudioP" : "MTLSVideoP"}:${name}`; }
  clipCentre(c) { return [this.x0 + (c.start + c.dur / 2) * this.pps, 520 + 30 * c.track]; }
  total() { return Math.max(0, ...[...this.clips.values()].map((c) => c.start + c.dur)); }

  async ax() {
    const lines = ['Window: "剪映专业版", App: VideoFusion-macOS.', "0 标准窗口 剪映专业版"];
    this.cards.forEach((c, i) => lines.push(`\t${i + 1} 按钮 material.library.item.ab12%2C0000-${i}%2Ccd34.${encodeURIComponent(c.name)}.apply, Secondary Actions: Raise`));
    lines.push("\t90 文本 Description: currentProgress|00:00:00:00, Value: currentProgress", "\t91 文本 Description: adsorb", "\t92 文本 Description: MainTimeLineRoot");
    for (const [name, c] of this.clips) for (let i = 0; i <= c.cuts.length; i++) lines.push(`\t93 文本 Description: ${this.label(name)}`);
    return lines.join("\n");
  }

  async elementCentre(_app, { text }) {
    if (text === "adsorb") return { point: [...this.snapAt] };
    if (text === "cutoff") return { point: [...this.cutAt] };
    const card = this.cards.find((c) => text.endsWith(`.${encodeURIComponent(c.name)}.apply`) && text.startsWith("material.library.item."));
    if (card) return { point: this.apply(card) };
    for (const [name, c] of this.clips) if (this.label(name) === text) return { point: this.clipCentre(c) };
    return null;
  }

  async elementLabel(_app, text) {
    if (text === "currentProgress") return `currentProgress|${timecode(this.playhead, this.fps)}`;
    if (text === "totalProgress") return `totalProgress|${timecode(this.total(), this.fps)}`;
    return null;
  }

  async windowFrame() { return { ...this.win }; }
  lastSize() { return this.size ?? null; }
  near(p, q, r = 6) { return Math.abs(p[0] - q[0]) <= r && Math.abs(p[1] - q[1]) <= r; }

  async clickPoint(_app, p) {
    this.clicks.push(p);
    if (this.near(p, this.snapAt)) { this.snapping = !this.snapping; return; }
    if (this.near(p, this.cutAt)) {
      for (const c of this.clips.values()) if (this.playhead > c.start && this.playhead < c.start + c.dur && !c.cuts.includes(this.playhead)) c.cuts.push(this.playhead);
      return;
    }
    if (Math.abs(p[1] - this.rulerY) <= 3) {
      // Ruler clicks ignore snapping; past the project's end the playhead stops there.
      const t = Math.min(Math.max(0, (p[0] - this.x0) / this.pps), this.total() || Infinity);
      this.playhead = Math.round(t * this.fps) / this.fps;
      return;
    }
    const card = this.cards.find((c) => this.near(p, c.thumb, 30));
    if (card && !this.near(p, [card.thumb[0] + DX, card.thumb[1] + DY])) { this.selected = card; return; }
    const plus = this.cards.find((c) => this.near(p, [c.thumb[0] + DX, c.thumb[1] + DY]));
    if (plus && this.selected === plus && !this.clips.has(plus.name)) this.clips.set(plus.name, { start: this.playhead, dur: plus.dur, track: this.clips.size, cuts: [] });
  }

  async dragPoints(_app, from, to) {
    this.drags++;
    for (const c of this.clips.values()) {
      const [cx, cy] = this.clipCentre(c);
      if (Math.abs(from[0] - cx) < 1 && Math.abs(from[1] - cy) < 1) c.start = Math.max(0, c.start + (to[0] - from[0]) / this.pps);
    }
  }

  // A frame at maxWidth (default the window's width) with the snapping switch drawn teal or white.
  async frame(_app, { maxWidth } = {}) {
    const k = (maxWidth ?? this.win.width) / this.win.width;
    const width = Math.round(this.win.width * k), height = Math.round(this.win.height * k);
    const data = Buffer.alloc(width * height * 4, 30);
    const [cx, cy] = [(this.snapAt[0] - this.win.x) * k, (this.snapAt[1] - this.win.y) * k];
    for (let y = Math.round(cy - 3); y <= Math.round(cy + 3); y++) {
      for (let x = Math.round(cx - 3); x <= Math.round(cx + 3); x++) {
        const i = (y * width + x) * 4;
        data.set(this.snapping ? [40, 200, 190, 255] : [235, 235, 235, 255], i);
      }
    }
    this.size = { width, height };
    return encodePng({ width, height, data });
  }
}
