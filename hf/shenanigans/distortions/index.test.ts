import { assert } from "chai";
import {
  createDistortionController,
  DistortionEnvironment,
  DistortionRenderer,
  rendererOverrideFromSearch,
  selectRenderer,
} from "./index.js";

class FakeClassList {
  private readonly values = new Set<string>();

  add(...tokens: string[]): void {
    tokens.forEach((token) => this.values.add(token));
  }

  remove(...tokens: string[]): void {
    tokens.forEach((token) => this.values.delete(token));
  }

  contains(token: string): boolean {
    return this.values.has(token);
  }
}

class FakeElement {
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  readonly classList = new FakeClassList();
  readonly style: Record<string, string> = {};
  parent?: FakeElement;

  constructor(readonly tagName: string) {}

  get id(): string {
    return this.attributes.get("id") ?? "";
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  remove(): void {
    if (this.parent === undefined) {
      return;
    }
    const index = this.parent.children.indexOf(this);
    if (index !== -1) {
      this.parent.children.splice(index, 1);
    }
    this.parent = undefined;
  }
}

class FakeDocument {
  readonly documentElement = new FakeElement("html");
  readonly body = new FakeElement("body");

  constructor() {
    this.documentElement.appendChild(this.body);
  }

  createElement(name: string): FakeElement {
    return new FakeElement(name);
  }

  createElementNS(_namespace: string, name: string): FakeElement {
    return new FakeElement(name);
  }

  getElementById(id: string): FakeElement | null {
    return this.find(this.documentElement, (element) => element.id === id);
  }

  find(
    element: FakeElement,
    predicate: (candidate: FakeElement) => boolean,
  ): FakeElement | null {
    if (predicate(element)) {
      return element;
    }
    for (const child of element.children) {
      const match = this.find(child, predicate);
      if (match !== null) {
        return match;
      }
    }
    return null;
  }
}

class FakeRuntime {
  readonly document = new FakeDocument();
  readonly animationFrames = new Map<number, FrameRequestCallback>();
  readonly timeouts = new Map<number, () => void>();
  userAgent = "Mozilla/5.0 Firefox/141.0";
  reducedMotion = false;
  rendererOverride?: DistortionRenderer;
  private nextHandle = 1;

  environment(): DistortionEnvironment {
    return {
      document: this.document as unknown as Document,
      userAgent: this.userAgent,
      rendererOverride: this.rendererOverride,
      prefersReducedMotion: () => this.reducedMotion,
      requestAnimationFrame: (callback) => {
        const handle = this.nextHandle++;
        this.animationFrames.set(handle, callback);
        return handle;
      },
      cancelAnimationFrame: (handle) => this.animationFrames.delete(handle),
      setTimeout: (callback) => {
        const handle = this.nextHandle++;
        this.timeouts.set(handle, callback);
        return handle;
      },
      clearTimeout: (handle) => this.timeouts.delete(handle),
    };
  }

  append(id: string, parent: FakeElement = this.document.body): FakeElement {
    const element = new FakeElement("div");
    element.setAttribute("id", id);
    parent.appendChild(element);
    return element;
  }

  flushAnimationFrames(): void {
    const callbacks = [...this.animationFrames.values()];
    this.animationFrames.clear();
    callbacks.forEach((callback) => callback(0));
  }

  fireTimeout(): void {
    const callback = [...this.timeouts.values()][0];
    this.timeouts.clear();
    callback?.();
  }
}

describe("distortion renderer selection", () => {
  it("uses SVG for Gecko and desktop Blink browsers", () => {
    const userAgents = [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:141.0) Gecko/20100101 Firefox/141.0",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36 OPR/121.0.0.0",
      "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36",
    ];

    userAgents.forEach((userAgent) => assert.equal(selectRenderer(userAgent), "svg"));
  });

  it("uses CSS for Safari, Apple WebKit shells, and iOS browsers", () => {
    const userAgents = [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/15.6 Safari/605.1.15",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.6 Safari/605.1.15",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 CriOS/140.0 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 FxiOS/141.0 Mobile/15E148 Safari/605.1.15",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 CriOS/140.0 Mobile/15E148 Safari/604.1",
    ];

    userAgents.forEach((userAgent) => assert.equal(selectRenderer(userAgent), "css"));
  });

  it("uses CSS when reduced motion is requested", () => {
    assert.equal(selectRenderer("Mozilla/5.0 Firefox/141.0", true), "css");
  });

  it("only accepts the safe CSS query override", () => {
    assert.equal(rendererOverrideFromSearch("?distortionRenderer=css"), "css");
    assert.isUndefined(rendererOverrideFromSearch("?distortionRenderer=svg"));
    assert.isUndefined(rendererOverrideFromSearch("?distortionRenderer=CSS"));
    assert.isUndefined(rendererOverrideFromSearch("?name=player"));
  });
});

describe("distortion lifecycle", () => {
  it("can force the CSS renderer without changing automatic browser detection", () => {
    const runtime = new FakeRuntime();
    runtime.rendererOverride = "css";
    const canvas = runtime.append("viewport");
    const controller = createDistortionController(runtime.environment());

    controller.Begin("water");
    runtime.flushAnimationFrames();

    assert.isTrue(canvas.classList.contains("hf-distortion-water-css"));
    assert.isNull(runtime.document.getElementById("hf-distortion-definitions"));
  });

  it("injects the SVG filters before applying the canvas class on the next frame", () => {
    const runtime = new FakeRuntime();
    const canvas = runtime.append("viewport");
    const controller = createDistortionController(runtime.environment());

    controller.Begin("water", 8000);

    const definitions = runtime.document.getElementById("hf-distortion-definitions");
    assert.isNotNull(definitions);
    assert.isFalse(canvas.classList.contains("hf-distortion-water-svg"));

    runtime.flushAnimationFrames();
    assert.isTrue(canvas.classList.contains("hf-distortion-water-svg"));
  });

  it("builds the water and vertical filters from the supplied effects", () => {
    const runtime = new FakeRuntime();
    runtime.append("viewport");
    const controller = createDistortionController(runtime.environment());

    controller.Begin("water");

    const water = runtime.document.getElementById("hf-water-wiggle-filter");
    const vertical = runtime.document.getElementById("hf-vertical-line-noise-filter");
    assert.equal(water?.getAttribute("color-interpolation-filters"), "sRGB");
    assert.equal(vertical?.getAttribute("width"), "130%");

    const waterTurbulence = runtime.document.find(
      water!,
      (element) => element.tagName === "feTurbulence",
    );
    const verticalTurbulence = runtime.document.find(
      vertical!,
      (element) => element.tagName === "feTurbulence",
    );
    assert.equal(waterTurbulence?.getAttribute("baseFrequency"), "0.01 0.01");
    assert.equal(verticalTurbulence?.getAttribute("baseFrequency"), "0.3 0.005");
    assert.equal(verticalTurbulence?.children[0].getAttribute("attributeName"), "baseFrequency");

    const displacement = runtime.document.find(
      water!,
      (element) => element.tagName === "feDisplacementMap",
    );
    assert.equal(waterTurbulence?.getAttribute("numOctaves"), "2");
    assert.equal(displacement?.getAttribute("scale"), "60");
    assert.equal(displacement?.getAttribute("xChannelSelector"), "R");
    assert.equal(displacement?.getAttribute("yChannelSelector"), "G");
  });

  it("uses the Safari fallback class and adds a vertical overlay inside the frame", () => {
    const runtime = new FakeRuntime();
    runtime.userAgent = "Mozilla/5.0 Macintosh AppleWebKit/605.1.15 Version/18.6 Safari/605.1.15";
    const frame = runtime.append("viewport-frame");
    const canvas = runtime.append("viewport", frame);
    const controller = createDistortionController(runtime.environment());

    controller.Begin("vertical");
    runtime.flushAnimationFrames();

    assert.isTrue(canvas.classList.contains("hf-distortion-vertical-css"));
    assert.isNull(runtime.document.getElementById("hf-distortion-definitions"));
    assert.lengthOf(frame.children, 2);
    assert.isTrue(frame.children[1].classList.contains("hf-distortion-overlay"));
    assert.isTrue(frame.children[1].classList.contains("hf-distortion-overlay-vertical"));

    controller.End();
    assert.isFalse(canvas.classList.contains("hf-distortion-vertical-css"));
    assert.lengthOf(frame.children, 1);
  });

  it("retriggering replaces pending work and resets cleanup to the newest timeout", () => {
    const runtime = new FakeRuntime();
    const canvas = runtime.append("viewport");
    const controller = createDistortionController(runtime.environment());

    controller.Begin("water", 1000);
    const staleFrame = [...runtime.animationFrames.values()][0];
    const staleTimeout = [...runtime.timeouts.values()][0];
    controller.Begin("vertical", 2000);

    staleFrame(0);
    staleTimeout();

    assert.equal(runtime.animationFrames.size, 1);
    assert.equal(runtime.timeouts.size, 1);
    assert.isFalse(canvas.classList.contains("hf-distortion-water-svg"));
    runtime.flushAnimationFrames();
    assert.isTrue(canvas.classList.contains("hf-distortion-vertical-svg"));
  });

  it("switches effects cleanly and ends when the active timeout fires", () => {
    const runtime = new FakeRuntime();
    const canvas = runtime.append("viewport");
    const controller = createDistortionController(runtime.environment());

    controller.Begin("water");
    runtime.flushAnimationFrames();
    controller.Begin("vertical");
    runtime.flushAnimationFrames();

    assert.isFalse(canvas.classList.contains("hf-distortion-water-svg"));
    assert.isTrue(canvas.classList.contains("hf-distortion-vertical-svg"));
    runtime.fireTimeout();
    assert.isFalse(canvas.classList.contains("hf-distortion-vertical-svg"));
    assert.isNull(runtime.document.getElementById("hf-distortion-definitions"));
  });

  it("is safe for missing canvases, invalid durations, and repeated End calls", () => {
    const runtime = new FakeRuntime();
    const controller = createDistortionController(runtime.environment());

    controller.Begin("water");
    controller.Begin("water", 0);
    controller.Begin("water", Number.NaN);
    controller.End();
    controller.End();

    assert.equal(runtime.animationFrames.size, 0);
    assert.equal(runtime.timeouts.size, 0);
    assert.isNull(runtime.document.getElementById("hf-distortion-definitions"));
  });
});
