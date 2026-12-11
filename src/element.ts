import { h, render } from "preact";
import { CONFIG_ATTRS, resolveWidgetConfig, type WidgetConfig } from "./core/config";
import { App } from "./ui/App";
import stylesCss from "./ui/styles.css?inline";

let sharedSheet: CSSStyleSheet | null = null;

function getSharedStyleSheet(): CSSStyleSheet | null {
  if (typeof CSSStyleSheet === "undefined") return null;
  if (sharedSheet) return sharedSheet;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(stylesCss);
    sharedSheet = sheet;
    return sharedSheet;
  } catch {
    return null;
  }
}

export class HivequsElement extends HTMLElement {
  static get observedAttributes(): readonly string[] {
    return CONFIG_ATTRS;
  }

  private readonly shadow: ShadowRoot;
  private readonly mountPoint: HTMLDivElement;
  private sourceScript: HTMLScriptElement | null = null;
  private observer: IntersectionObserver | null = null;
  private activated = false;
  private connected = false;

  constructor() {
    super();
    this.shadow = this.attachShadow({ mode: "open" });

    const sheet = getSharedStyleSheet();
    if (sheet && "adoptedStyleSheets" in this.shadow) {
      this.shadow.adoptedStyleSheets = [sheet];
    } else {
      const styleEl = document.createElement("style");
      styleEl.textContent = stylesCss;
      this.shadow.appendChild(styleEl);
    }

    this.mountPoint = document.createElement("div");
    this.shadow.appendChild(this.mountPoint);
  }

  /** Associates a `<script data-hivequs>` tag as fallback attribute source. */
  attachSourceScript(scriptEl: HTMLScriptElement): void {
    this.sourceScript = scriptEl;
    if (this.connected) {
      this.renderTree();
    }
  }

  connectedCallback(): void {
    this.connected = true;
    const config = this.computeConfig();

    if (config.lazy === "visible" && typeof IntersectionObserver !== "undefined") {
      this.activated = false;
      this.observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            this.activated = true;
            this.observer?.disconnect();
            this.observer = null;
            this.renderTree();
          }
        },
        { rootMargin: "200px 0px" }
      );
      this.observer.observe(this);
    } else {
      this.activated = true;
    }

    this.renderTree();
  }

  disconnectedCallback(): void {
    this.connected = false;
    this.observer?.disconnect();
    this.observer = null;
    render(null, this.mountPoint);
  }

  attributeChangedCallback(): void {
    if (this.connected) {
      this.renderTree();
    }
  }

  private computeConfig(): WidgetConfig {
    return resolveWidgetConfig(this, this.sourceScript, this.ownerDocument, window);
  }

  private renderTree(): void {
    const config = this.computeConfig();
    render(h(App, { config, activated: this.activated }), this.mountPoint);
  }
}
