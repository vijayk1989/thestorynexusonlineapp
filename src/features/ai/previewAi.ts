export const isEditorE2E = import.meta.env.DEV && import.meta.env.VITE_E2E === "true";

// Vitest exercises the provider adapters with mocked requests.
export const canUseAiProviders = isEditorE2E || (import.meta.env.DEV && import.meta.env.MODE === "test");

export function requireAiProviders() {
    if (!canUseAiProviders) {
        throw new Error("AI generation and provider setup are unavailable in the web preview.");
    }
}
