import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Los tests resuelven `@/` como Next (los paths del tsconfig): `@/lib/api` es `src/lib/api`.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
});
