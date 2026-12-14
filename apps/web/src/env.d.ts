/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional absolute origin of the FIRSTBEAT server (defaults to same origin, proxied in dev). */
  readonly VITE_SERVER_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}

/** Shape Detection API (Chromium / Android). Not yet in the TypeScript DOM lib. */
interface DetectedBarcode {
  rawValue: string
  format: string
}

interface BarcodeDetectorOptions {
  formats?: string[]
}

declare class BarcodeDetector {
  constructor(options?: BarcodeDetectorOptions)
  static getSupportedFormats(): Promise<string[]>
  detect(source: ImageBitmapSource): Promise<DetectedBarcode[]>
}

interface Window {
  BarcodeDetector?: typeof BarcodeDetector
  webkitAudioContext?: typeof AudioContext
}
