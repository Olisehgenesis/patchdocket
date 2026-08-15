/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_PATCHDOCKET_API_URL?: string;
  readonly VITE_PATCHDOCKET_ANALYZE_PATH?: string;
  readonly VITE_PATCHDOCKET_CONTEXT_PACK_PATH?: string;
  readonly VITE_PATCHDOCKET_API_MODE?: "api" | "auto" | "demo";
  readonly VITE_PATCHPROOF_API_URL?: string;
  readonly VITE_PATCHPROOF_ANALYZE_PATH?: string;
  readonly VITE_PATCHPROOF_CONTEXT_PACK_PATH?: string;
  readonly VITE_PATCHPROOF_API_MODE?: "api" | "auto" | "demo";
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
