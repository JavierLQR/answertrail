# 0004 · Una ruta {proxy+} por prefijo en el API Gateway compartido

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Enfoque 13.

## Contexto

Un solo API Gateway REST sirve a varios servicios, y cada uno tiene su propio state de Terraform.
Si cada servicio creara sus rutas, el despliegue del API quedaría repartido entre varios states.

## Decisión

- **`infra/shared` define toda la superficie de la API:** una ruta `{proxy+}` por prefijo (`/auth`,
  `/me`…) hacia la Lambda `api` del servicio dueño, buscada por su nombre.
- **Cada servicio crea su Lambda y su permiso de invocación.**
- **Nest reparte las rutas internas.**

## Consecuencias

- Un servicio cambia sus rutas sin tocar el API Gateway; solo un prefijo nuevo pasa por
  `infra/shared`.
- `serverless-express` arma la ruta con `pathParameters.proxy`, así que `createNestHandler` le pasa
  la ruta completa (ver `packages/lambda/src/full-path.ts`).
