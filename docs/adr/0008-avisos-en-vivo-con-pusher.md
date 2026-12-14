# 0008 · Avisos en vivo con Pusher: mensajes delgados y la caché de la web

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Tiempo real; Eventos.

## Contexto

Indexar un documento o responder un cuestionario tarda de segundos a minutos. La web tiene que
enseñar el avance sin que la persona pulse "Actualizar" y sin preguntar cada pocos segundos. Cada
empresa solo puede ver lo suyo. Y el proyecto tiene que poder probarse sin pagar nada.

## Decisión

- **Pusher Channels** (decidido con el usuario), con un canal privado por empresa,
  `private-company-<companyId>`. Solo `notifications` conoce Pusher:
  - `live` escucha en el bus los eventos que la web enseña y manda un aviso por cada uno;
  - `POST /realtime/auth` firma el permiso del canal, y solo el de la empresa del JWT.
- **Mensajes delgados:** el aviso dice qué cambió (estado, avance, motivo), nunca el contenido. La
  web aplica el aviso a lo que ya tiene en la caché de TanStack Query, y trae lo grande (el texto de
  las respuestas) con su GET de siempre, juntando las peticiones en una cada 3 s como mucho.
- **Lo que viene de fuera se valida:** la web comprueba cada aviso con zod y descarta el que no
  cumple el contrato.
- **Nunca se cuenta dos veces:** una pregunta suma al contador solo al pasar de "sin resultado" a
  "con resultado", y solo mientras se responde; si no está en la caché, se pide el GET en vez de
  sumar.
- **Nada retrocede:** EventBridge y SQS no garantizan el orden, y un GET puede traer datos de antes
  del último aviso. Ni lo uno ni lo otro devuelve un documento, una pregunta o un cuestionario a un
  estado anterior: la caché solo avanza.
- **Al quedar suscrita al canal** (la primera vez y tras cada reconexión) la web vuelve a pedir
  todo: lo que pasó mientras tanto llega con los GET. Si el permiso del canal falla por algo
  pasajero, lo reintenta.
- **Sin claves todo funciona igual que antes:** `live` descarta los avisos (sin reintentar ni
  llenar su DLQ) y las páginas conservan su botón "Actualizar".

## Consecuencias

- Pusher limita cada mensaje a 10 KB y cuenta los mensajes del día (la capa Sandbox es gratis): un
  aviso por evento, pequeño, cabe de sobra.
- Un aviso perdido o atrasado no deja la página mal para siempre: el siguiente GET (por otro aviso,
  al terminar o al volver a suscribirse) la pone al día, y un aviso viejo nunca la hace retroceder.
- Se probó de punta a punta en LocalStack con soketi, un servidor compatible con Pusher: Lambda →
  soketi → pusher-js en Chromium. En el repo no hay soketi: con Pusher de verdad basta con las
  claves en `.env`.
