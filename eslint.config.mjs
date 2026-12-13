// ESLint para todo el monorepo. Además de las reglas de TypeScript, vigila las fronteras:
// un servicio no puede importar de otro servicio, ni una feature de la web de otra feature.
import { readdirSync } from 'node:fs';
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import { importX } from 'eslint-plugin-import-x';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Una zona por subcarpeta de `dir`: esa carpeta no puede importar de sus hermanas. Se calcula al
// lanzar ESLint, así un servicio o una feature nuevos quedan vigilados sin tocar este archivo.
function siblingZones(dir) {
  let names;
  try {
    names = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return []; // la carpeta todavía no existe
  }
  return names.map((name) => ({ target: `${dir}/${name}`, from: dir, except: [`./${name}`] }));
}

const zones = [...siblingZones('./services'), ...siblingZones('./web/src/features')];

export default defineConfig(
  {
    ignores: [
      '**/node_modules',
      '**/dist',
      '**/.next',
      '**/out',
      '**/coverage',
      '**/.terraform',
      '**/.build',
      'docs/architecture/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  // Los scripts .mjs corren en Node: process, console…
  { files: ['**/*.mjs'], languageOptions: { globals: globals.node } },
  {
    plugins: { 'import-x': importX },
    settings: {
      // El resolver de TypeScript entiende los alias (@/features/…) de cada tsconfig: sin él, una
      // importación por alias entre features se colaría.
      'import-x/resolver-next': [
        createTypeScriptImportResolver({
          noWarnOnMultipleProjects: true,
          project: [
            'tsconfig.base.json',
            'packages/*/tsconfig.json',
            'services/*/tsconfig.json',
            'web/tsconfig.json',
          ],
        }),
      ],
    },
    // La regla no admite una lista vacía: sin servicios ni features no hay fronteras que vigilar.
    rules: zones.length > 0 ? { 'import-x/no-restricted-paths': ['error', { zones }] } : {},
  },
  // Las reglas de Next (React, hooks, accesibilidad) solo para la web.
  ...nextVitals.map((config) => ({
    ...config,
    files: ['web/**/*.{ts,tsx}'],
    settings: { ...config.settings, next: { rootDir: 'web' } },
  })),
);
