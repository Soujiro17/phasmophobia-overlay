import {
  defaultHarnessState,
  HARNESS_SCALES,
  HARNESS_VIEWPORTS,
  TEST_HARNESS_VERSION,
  type HarnessScenario,
  type HarnessState,
} from "./contract.ts";

export type RendererHarness = Readonly<{
  version: typeof TEST_HARNESS_VERSION;
  getState(): HarnessState;
  setScenario(scenario: HarnessScenario): HarnessState;
  setViewport(name: HarnessState["viewport"]["name"]): HarnessState;
  setScale(scale: (typeof HARNESS_SCALES)[number]): HarnessState;
  reset(): HarnessState;
}>;

declare global {
  interface Window {
    __PHASMO_TEST_HARNESS__?: RendererHarness;
  }
}

/** Installs no UI and no production behavior; it only exposes deterministic test metadata. */
export function installRendererHarness(): RendererHarness {
  let state = defaultHarnessState();
  const harness: RendererHarness = {
    version: TEST_HARNESS_VERSION,
    getState: () => state,
    setScenario: (scenario) => {
      state = { ...state, scenario };
      return state;
    },
    setViewport: (name) => {
      const viewport = HARNESS_VIEWPORTS.find((item) => item.name === name);
      if (!viewport) throw new Error(`Unknown harness viewport: ${name}`);
      state = { ...state, viewport };
      return state;
    },
    setScale: (scale) => {
      if (!HARNESS_SCALES.includes(scale)) throw new Error(`Unknown harness scale: ${scale}`);
      state = { ...state, scale };
      return state;
    },
    reset: () => {
      state = defaultHarnessState();
      return state;
    },
  };
  window.__PHASMO_TEST_HARNESS__ = harness;
  return harness;
}
