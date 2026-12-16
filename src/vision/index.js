// Vision: grounding (where is X?) and checks (is Y true?) on one frame, through a Provider.
import { Provider } from "./provider.js";
import {
  imageSize, locatePrompt, locateManyPrompt, LOCATE_SYSTEM, parsePair, parsePairs, toPixels, parseYes,
} from "./grounding.js";

// How several targets on one frame are grounded: "batch" asks once for every point (one
// prefill of the image), "parallel" sends one request per target at once, "sequential" one
// after another. oMLX serializes parallel requests, so there "parallel" is the slowest.
export const MULTI_MODES = ["batch", "parallel", "sequential"];

export class Vision {
  constructor(providerCfg) {
    this.provider = new Provider(providerCfg);
    this.multi = providerCfg.multiTarget ?? "batch";
    if (!MULTI_MODES.includes(this.multi)) throw new Error(`multiTarget must be one of ${MULTI_MODES.join(", ")}`);
  }

  frame(buf) {
    const size = imageSize(buf);
    if (!size) throw new Error("frame is neither PNG nor JPEG");
    return { bytes: buf, mime: size.mime, size };
  }

  // Centre of the described element in frame pixels, or point null. Streaming providers stop
  // as soon as a labelled coordinate pair is complete.
  async locate(buf, description) {
    const image = this.frame(buf);
    const conv = this.provider.convention;
    const r = await this.provider.ask(image, locatePrompt(description, conv, image.size), {
      system: LOCATE_SYSTEM,
      done: (text) => parsePair(text, false) !== null,
    });
    const point = toPixels(parsePair(r.text, true), conv, image.size);
    return { point, raw: r.text, ms: r.ms, firstTokenMs: r.firstTokenMs, aborted: r.aborted, size: image.size };
  }

  // Every target in one model call; generation stops once all pairs are in. Returns one result
  // per description, or null when the model did not return exactly one pair per target.
  async locateBatch(buf, descriptions) {
    const image = this.frame(buf);
    const conv = this.provider.convention;
    const n = descriptions.length;
    const r = await this.provider.ask(image, locateManyPrompt(descriptions, conv, image.size), {
      system: LOCATE_SYSTEM,
      done: (text) => parsePairs(text).length >= n,
      maxTokens: Math.max(this.provider.maxTokens, 24 * n + 32),
    });
    const pairs = parsePairs(r.text);
    if (pairs.length < n) return null;
    return pairs.slice(0, n).map((p) => ({
      point: toPixels(p, conv, image.size), raw: r.text, ms: r.ms, firstTokenMs: r.firstTokenMs, aborted: r.aborted, size: image.size, batch: n,
    }));
  }

  // Several targets on the same frame, by the configured mode; batch falls back to sequential
  // when the answer does not hold one point per target.
  async locateMany(buf, descriptions, mode = this.multi) {
    if (mode === "batch") {
      const r = await this.locateBatch(buf, descriptions);
      if (r && r.every((x) => x.point)) return r;
      mode = "sequential";
    }
    if (mode === "parallel") return Promise.all(descriptions.map((d) => this.locate(buf, d)));
    const out = [];
    for (const d of descriptions) out.push(await this.locate(buf, d));
    return out;
  }

  async check(buf, question) {
    const image = this.frame(buf);
    const r = await this.provider.ask(image, `${question}\nAnswer only "yes" or "no".`, {
      done: (text) => /\b(yes|no)\b|是|否/i.test(text),
    });
    return { yes: parseYes(r.text), raw: r.text, ms: r.ms };
  }
}
