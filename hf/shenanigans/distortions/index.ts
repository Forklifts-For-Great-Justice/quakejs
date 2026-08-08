export type DistortionEffect = "water" | "vertical";
export type DistortionRenderer = "svg" | "css";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const DEFINITIONS_ID = "hf-distortion-definitions";
const WATER_FILTER_ID = "hf-water-wiggle-filter";
const VERTICAL_FILTER_ID = "hf-vertical-line-noise-filter";
const OVERLAY_CLASSES = ["hf-distortion-overlay", "hf-distortion-overlay-vertical"];
const CANVAS_CLASSES = [
  "hf-distortion-water-svg",
  "hf-distortion-vertical-svg",
  "hf-distortion-water-css",
  "hf-distortion-vertical-css",
];

export interface DistortionEnvironment {
  readonly document: Document;
  readonly userAgent: string;
  readonly rendererOverride?: DistortionRenderer;
  prefersReducedMotion(): boolean;
  requestAnimationFrame(callback: FrameRequestCallback): number;
  cancelAnimationFrame(handle: number): void;
  setTimeout(callback: () => void, duration: number): number;
  clearTimeout(handle: number): void;
}

interface ActiveDistortion {
  canvas: HTMLElement;
  animationFrame: number;
  timeout: number;
  definitions?: SVGSVGElement;
  overlay?: HTMLElement;
  generation: number;
}

function isAppleWebKit(userAgent: string): boolean {
  if (!/AppleWebKit/i.test(userAgent)) {
    return false;
  }

  if (/iPhone|iPad|iPod|Macintosh.*Mobile|CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent)) {
    return true;
  }

  return !/Chrome|Chromium|Edg|OPR|Android/i.test(userAgent);
}

export function selectRenderer(
  userAgent: string,
  prefersReducedMotion: boolean = false,
): DistortionRenderer {
  return prefersReducedMotion || isAppleWebKit(userAgent) ? "css" : "svg";
}

export function rendererOverrideFromSearch(search: string): DistortionRenderer | undefined {
  return new URLSearchParams(search).get("distortionRenderer") === "css"
    ? "css"
    : undefined;
}

function appendSvgElement<K extends keyof SVGElementTagNameMap>(
  document: Document,
  parent: Element,
  name: K,
  attributes: Record<string, string>,
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NAMESPACE, name);
  for (const [attribute, value] of Object.entries(attributes)) {
    element.setAttribute(attribute, value);
  }
  parent.appendChild(element);
  return element;
}

function appendFilter(
  document: Document,
  definitions: SVGDefsElement,
  effect: DistortionEffect,
): void {
  const vertical = effect === "vertical";
  const filter = appendSvgElement(document, definitions, "filter", {
    id: vertical ? VERTICAL_FILTER_ID : WATER_FILTER_ID,
    x: "-15%",
    y: "-15%",
    width: "130%",
    height: "130%",
    "color-interpolation-filters": "sRGB",
  });
  const turbulence = appendSvgElement(document, filter, "feTurbulence", {
    type: "turbulence",
    baseFrequency: vertical ? "0.3 0.005" : "0.01 0.01",
    numOctaves: "2",
    seed: "1",
    result: `${effect}-turbulence`,
  });

  if (vertical) {
    appendSvgElement(document, turbulence, "animate", {
      attributeName: "baseFrequency",
      from: "0.001 0.001",
      to: "1 0.001",
      dur: "5s",
      repeatCount: "indefinite",
    });
  }

  const rotation = appendSvgElement(document, filter, "feColorMatrix", {
    in: `${effect}-turbulence`,
    result: `${effect}-rotation`,
    type: "hueRotate",
    values: "0",
  });
  appendSvgElement(document, rotation, "animate", {
    attributeName: "values",
    from: "0",
    to: "360",
    dur: "1s",
    repeatCount: "indefinite",
  });
  appendSvgElement(document, filter, "feDisplacementMap", {
    in: "SourceGraphic",
    in2: `${effect}-rotation`,
    scale: "60",
    xChannelSelector: "R",
    yChannelSelector: "G",
  });
}

function injectDefinitions(document: Document): SVGSVGElement | undefined {
  if (document.getElementById(DEFINITIONS_ID) !== null) {
    return undefined;
  }

  const parent = document.body ?? document.documentElement;
  if (parent === null) {
    return undefined;
  }

  const svg = appendSvgElement(document, parent, "svg", {
    id: DEFINITIONS_ID,
    width: "0",
    height: "0",
    "aria-hidden": "true",
    focusable: "false",
  });
  svg.style.position = "absolute";
  svg.style.overflow = "hidden";
  const definitions = appendSvgElement(document, svg, "defs", {});
  appendFilter(document, definitions, "water");
  appendFilter(document, definitions, "vertical");
  return svg;
}

function removeClasses(element: HTMLElement, classes: readonly string[]): void {
  for (const className of classes) {
    element.classList.remove(className);
  }
}

function browserEnvironment(): DistortionEnvironment | undefined {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return undefined;
  }

  return {
    document,
    userAgent: navigator.userAgent,
    rendererOverride: rendererOverrideFromSearch(window.location.search),
    prefersReducedMotion: () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    requestAnimationFrame: (callback) => window.requestAnimationFrame(callback),
    cancelAnimationFrame: (handle) => window.cancelAnimationFrame(handle),
    setTimeout: (callback, duration) => window.setTimeout(callback, duration),
    clearTimeout: (handle) => window.clearTimeout(handle),
  };
}

export interface DistortionController {
  Begin(effect: DistortionEffect, duration?: number): void;
  End(): void;
}

export function createDistortionController(environment: DistortionEnvironment): DistortionController {
  let active: ActiveDistortion | undefined;
  let generation = 0;

  function End(): void {
    if (active === undefined) {
      return;
    }

    environment.cancelAnimationFrame(active.animationFrame);
    environment.clearTimeout(active.timeout);
    removeClasses(active.canvas, CANVAS_CLASSES);
    active.definitions?.remove();
    active.overlay?.remove();
    active = undefined;
  }

  function Begin(effect: DistortionEffect, duration: number = 8000): void {
    End();
    if (!Number.isFinite(duration) || duration <= 0) {
      return;
    }

    const canvasElement = environment.document.getElementById("viewport");
    if (canvasElement === null) {
      return;
    }
    const canvas = canvasElement as HTMLElement;

    const renderer = environment.rendererOverride
      ?? selectRenderer(environment.userAgent, environment.prefersReducedMotion());
    const definitions = renderer === "svg"
      ? injectDefinitions(environment.document)
      : undefined;
    let overlay: HTMLElement | undefined;
    if (renderer === "css" && effect === "vertical") {
      const frame = environment.document.getElementById("viewport-frame");
      if (frame !== null) {
        overlay = environment.document.createElement("div");
        overlay.classList.add(...OVERLAY_CLASSES);
        overlay.setAttribute("aria-hidden", "true");
        frame.appendChild(overlay);
      }
    }

    const className = `hf-distortion-${effect}-${renderer}`;
    const currentGeneration = ++generation;
    const animationFrame = environment.requestAnimationFrame(() => {
      if (active?.generation === currentGeneration) {
        canvas.classList.add(className);
      }
    });
    const timeout = environment.setTimeout(() => {
      if (active?.generation === currentGeneration) {
        End();
      }
    }, duration);
    active = {
      canvas,
      animationFrame,
      timeout,
      definitions,
      overlay,
      generation: currentGeneration,
    };
  }

  return { Begin, End };
}

let defaultController: DistortionController | undefined;

function controller(): DistortionController | undefined {
  if (defaultController === undefined) {
    const environment = browserEnvironment();
    if (environment !== undefined) {
      defaultController = createDistortionController(environment);
    }
  }
  return defaultController;
}

export function Begin(effect: DistortionEffect, duration: number = 8000): void {
  controller()?.Begin(effect, duration);
}

export function WaterWiggle(duration: number = 8000): void {
  Begin("water", duration);
}

export function VerticalLineNoise(duration: number = 8000): void {
  Begin("vertical", duration);
}

export function End(): void {
  controller()?.End();
}
