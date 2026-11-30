import { parseConfig, type RuntimeConfig } from '../runtime-config'

declare global {
  interface Window {
    /** Written by `/config.js`, which the server renders from its environment at startup. */
    SKYTRACE_CONFIG?: RuntimeConfig
  }
}

/** This instance's settings. Outside a browser (in tests) every setting has its default. */
export const config: RuntimeConfig = (typeof window !== 'undefined' && window.SKYTRACE_CONFIG) || parseConfig({})
