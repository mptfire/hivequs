import { registerCustomSigner } from "./auth/providers";
import { hydrateCommentCounts } from "./count";
import { CONFIG_ATTRS } from "./core/config";
import { HivequsElement } from "./element";

export const ELEMENT_TAG = "hive-qus";

export function defineHivequsElement(): void {
  if (typeof customElements !== "undefined" && !customElements.get(ELEMENT_TAG)) {
    customElements.define(ELEMENT_TAG, HivequsElement);
  }
}

export function mountScriptTags(doc: Document = document): HivequsElement[] {
  defineHivequsElement();

  const scripts = Array.from(doc.querySelectorAll<HTMLScriptElement>("script[data-hivequs]"));
  const mounted: HivequsElement[] = [];

  for (const scriptEl of scripts) {
    if (scriptEl.dataset.hivequsMounted === "true") continue;
    scriptEl.dataset.hivequsMounted = "true";

    const widget = doc.createElement(ELEMENT_TAG) as HivequsElement;
    for (const attr of CONFIG_ATTRS) {
      const val = scriptEl.getAttribute(`data-${attr}`);
      if (val !== null) {
        widget.setAttribute(attr, val);
      }
    }
    widget.attachSourceScript(scriptEl);
    scriptEl.insertAdjacentElement("afterend", widget);
    mounted.push(widget);
  }

  return mounted;
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  defineHivequsElement();
  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        mountScriptTags(document);
        void hydrateCommentCounts(document);
      },
      { once: true }
    );
  } else {
    mountScriptTags(document);
    void hydrateCommentCounts(document);
  }
}

export { HivequsElement };
export { HiveRpcClient } from "./rpc/client";
export { buildCommentTree } from "./core/tree";
export { renderCommentMarkdown } from "./core/markdown";
export { canonicalizeUrl, deriveArticlePermlink } from "./shared/canonical";
export { registerCustomSigner as registerSigner, hydrateCommentCounts };
