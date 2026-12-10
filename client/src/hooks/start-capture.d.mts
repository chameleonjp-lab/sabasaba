export interface SabasabaLegacyStartCapture {
  enabled: boolean;
  recordStart(): void;
  dispose(): void;
}
export declare function createSabasabaLegacyStartCapture(options?: { host?: typeof globalThis; slug: "sabasaba_normal" | "sabasaba_endless" }): SabasabaLegacyStartCapture;
