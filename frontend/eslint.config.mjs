import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", ".next-scenario/**", ".next-onboarding/**", ".next-cleanup-check/**", ".next-slot-*/**", "out/**", "build/**", "tmp/**", "next-env.d.ts", "public/assets/maplibre/**"]),
]);

export default eslintConfig;
