# 0003 · Vitest en lugar de Jest

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Enfoque 12.

## Contexto

`jose` 6 y `ulid` 3 solo se publican como ESM. Jest en modo CommonJS no los carga sin parches de
transformación, y vendrán más paquetes así (por ejemplo `unpdf`).

## Decisión

Usar Vitest en todos los workspaces:
- `vitest run --dir src` para los tests unitarios;
- `vitest run --dir test` para los que necesitan LocalStack o el bundle construido.

## Consecuencias

- La forma de escribir los tests es la de Jest: `describe`, `it`, `expect` y `vi` en lugar de
  `jest`.
- No hay configuración de transformación que mantener.
