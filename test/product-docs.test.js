import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadProductDocs, lookupProductDocs, searchProductDocs, wantsProductDocs } from "../src/agent/product-docs.js";
import { toolsFor, toPlan } from "../src/agent/tools.js";
import { CHANNEL_TOOLS } from "../src/agent/channel.js";
import { instructions } from "../src/channel/instructions.js";

describe("product_docs self-knowledge", () => {
  it("loads sections from docs/product without leaking keyword comments", () => {
    const sections = loadProductDocs();
    assert.ok(sections.length >= 10, `expected >= 10 sections, got ${sections.length}`);
    for (const s of sections) {
      assert.ok(s.heading.length > 0);
      assert.ok(s.body.length > 0);
      assert.ok(!s.body.includes("<!-- keywords:"), `keyword comment leaked in ${s.heading}`);
    }
  });

  it("matches Chinese and English queries for virtual cursors and permissions", () => {
    const cursorHits = searchProductDocs("明明开了所有权限为什么看不到鼠标");
    assert.ok(cursorHits.length >= 1);
    assert.equal(cursorHits[0].heading, "Virtual agent cursors");

    const permHits = searchProductDocs("Accessibility Screen Recording onboarding");
    assert.ok(permHits.length >= 1);
    assert.equal(permHits[0].heading, "Permissions and onboarding (macOS)");

    const twHits = searchProductDocs("虛擬滑鼠 輔助使用");
    assert.ok(twHits.length >= 1);
    assert.ok(twHits.some((h) => h.heading === "Virtual agent cursors" || h.heading === "Permissions and onboarding (macOS)"));
  });

  it("formats list and search responses for the model", () => {
    const listed = lookupProductDocs({ list: true });
    assert.ok(listed.startsWith("ok:"));
    assert.ok(listed.includes("Virtual agent cursors"));

    const found = lookupProductDocs({ query: "快捷键 语音" });
    assert.ok(found.startsWith("ok:"));
    assert.ok(found.includes("Ctrl+Space"));
  });

  it("gates product_docs in toolsFor and exposes it in channel tools and instructions", () => {
    const plain = toolsFor([{ role: "user", content: "打开计算器算 12 * 34" }]).map((t) => t.function.name);
    assert.ok(!plain.includes("product_docs"));

    assert.ok(wantsProductDocs([{ role: "user", content: "为什么看不到你的鼠标？" }]));
    const help = toolsFor([{ role: "user", content: "为什么看不到你的鼠标？" }]).map((t) => t.function.name);
    assert.ok(help.includes("product_docs"));

    assert.deepEqual(toPlan("product_docs", { query: "cursor" }), { productDocs: { query: "cursor" } });
    assert.ok(CHANNEL_TOOLS.some((t) => t.name === "product_docs"));
    assert.ok(instructions("darwin").includes("product_docs"));
  });
});
