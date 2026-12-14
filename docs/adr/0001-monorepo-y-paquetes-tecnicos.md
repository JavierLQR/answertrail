# 0001 · Monorepo con paquetes técnicos compartidos

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Enfoques 3 y 11, Buenas prácticas 3.

## Contexto

Nueve microservicios en Lambda repetirían lo mismo en cada uno: arrancar Nest, validar la
configuración, verificar el JWT o abrir mensajes de una cola. Pero compartir código entre servicios
puede atarlos hasta convertirlos en un monolito distribuido.

## Decisión

- **Un monorepo con npm workspaces.**
- **Solo se comparte lo técnico**, en `packages/`: `contracts`, `auth`, `lambda` y, más adelante,
  `testing`. La lógica de negocio y las tablas nunca se comparten.
- **Los paquetes exportan su TypeScript sin compilar.** Cada Lambda se empaqueta en un solo archivo
  con esbuild.
- **Lo pesado va en subrutas** (desde el paso 2): `@answertrail/lambda/nest` y
  `@answertrail/auth/nest` llevan lo de Nest, y `@answertrail/contracts/bus` lo que habla con
  EventBridge. Así un worker o un authorizer no arrastran Nest, y la web no carga el SDK de AWS.

## Consecuencias

- No hay pasos de build por paquete.
- Knip vigila las dependencias y los exports sin usar, y ESLint vigila que un servicio no importe a
  otro.
