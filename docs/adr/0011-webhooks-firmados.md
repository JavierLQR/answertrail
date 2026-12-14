# 0011 · Webhooks firmados: un aviso por cada cuestionario aprobado

Fecha: 2026-12-13 · Estado: aceptada · Diseño: notifications (N1, N2); Flujos (aprobar);
Repo aparte `acme-webhooks`.

## Contexto

Cuando una persona aprueba un cuestionario, el sistema de su empresa tiene que enterarse sin
preguntar cada rato. El aviso tiene que poder comprobarse (que es nuestro y nadie lo cambió), no
puede perderse si el receptor está caído y no puede usarse para que nuestra Lambda llame a sitios
internos (SSRF).

## Decisión

- **La suscripción en SSM**, un SecureString por empresa (`/answertrail/<env>/webhooks/<id>`):
  `{ url, secrets }`. La lee el `sender` en cada intento, así un cambio vale al momento.
- **Standard Webhooks:** `webhook-id` (el `eventId`, el mismo en cada reintento),
  `webhook-timestamp`, `webhook-signature` (`v1,<base64>` = HMAC-SHA256 de `id.timestamp.cuerpo`
  con el secreto `whsec_…`) y `webhook-event`. El cuerpo: `{ type, id, occurredAt, data }`. Firma
  igual que el vector oficial del estándar.
- **Rotar sin cortar:** el secreto nuevo firma desde ya y el anterior sigue 24 horas; mientras, el
  aviso lleva las dos firmas y vale cualquiera.
- **Reintentos:** 2xx es entregado; cualquier otra cosa (un 5xx, un 3xx, un timeout de 5 s, un
  error de red) espera 30 s, 1 min, 2 min… doblando (como mucho 12 horas) en la cola SQS del
  `sender`. Tras 10 intentos, la DLQ y su alarma.
- **Nunca a una dirección privada:** al guardar, la URL tiene que ser https (en dev también http) y
  no puede ser `localhost` ni una IP privada (también las IPv6 que llevan una IPv4 dentro, como
  6to4 o NAT64, y los nombres escritos con punto final); los dominios de LocalStack valen solo en
  dev. Al
  enviar, cada dirección a la que resuelve el dominio se mira justo al conectar (un `lookup` propio
  en `node:https`), así un DNS que cambie no cuela una dirección interna. Las redirecciones no se
  siguen.
- **El registro de entregas**, la primera tabla de notifications: cada intento es un ítem nuevo
  (`DELIVERY#<ulid>`, con código, error, duración y URL), con TTL de 30 días. La página "Webhook"
  enseña las últimas 50.

## Consecuencias

- El receptor tiene que ignorar los repetidos por `webhook-id`: un reintento (o un fallo al apuntar
  la entrega) puede repetir un aviso ya entregado.
- Un receptor caído recibe el aviso en el siguiente reintento después de volver (las esperas
  doblan: puede tardar hasta un par de horas), si vuelve dentro de unas 4 horas (los 10 intentos);
  si no, queda en la DLQ y salta la alarma.
- Cambiar la URL durante los reintentos manda los siguientes a la URL nueva.
- Elegir qué eventos recibe cada empresa queda para más adelante: hoy, solo
  `QuestionnaireApproved`.
