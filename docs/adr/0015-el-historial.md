# 0015 · El historial: `audit` escucha el bus y cada servicio dice quién

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Servicios (`audit`, fase 4); Eventos (el sobre con
`actorId`; "todos → audit"); Modelo de datos · `audit`.

## Contexto

Un admin quiere saber quién hizo qué y cuándo en su empresa: quién invitó o quitó a alguien, quién
creó o borró una llave, quién subió, revisó, aprobó o descargó un cuestionario, quién tocó el
webhook, y qué cambió en el plan. Hasta aquí, muchas de esas acciones no dejaban rastro, y las que
borraban algo no sabían quién lo había hecho: el stream de DynamoDB dice qué cambió, no quién.

## Decisión

- **`audit` solo escucha** (como `emails`): un consumer guarda una entrada por evento auditable
  (`COMPANY#<id>` / `AT#<occurredAt>#<eventId>`, con el evento tal cual, una sola vez, un año) y
  `GET /audit` la enseña, solo a un admin, del más nuevo al más viejo, de 25 en 25.
- **Qué se guarda:** los eventos auditables, una lista en `packages/contracts` (`AUDITED_EVENTS`):
  las acciones de personas y llaves y los hitos (listo, sin cupo, falló, el plan, el pago). No el
  detalle de la IA pregunta a pregunta: es mucho y no es "quién hizo qué".
- **Lo que no dejaba rastro, lo publica el dueño del dato:**
  - `accounts`: `InviteCancelled`, `ApiKeyCreated`, `ApiKeyDeleted`, y el actor de `UserJoined`
    (quien entra) y `UserRemoved` (quien quitó);
  - `documents`: el actor de `DocumentDeleted`;
  - `questionnaires`: `QuestionReviewed` y `QuestionnaireExported` (una persona o una llave);
  - `notifications`: `WebhookChanged` (guardado, quitado o secreto rotado; nunca el secreto). El
    webhook vive en SSM, sin stream: lo publica su API directo, de mejor esfuerzo.
- **Borrar sin perder quién:** justo antes de borrar, la API apunta quién lo hace en la ficha
  (`removedBy`, `cancelledBy`, `deletedBy`), y el relay lo lee de la imagen vieja del stream. El
  borrado exige la marca de quien borra: si otro admin la pisa entre medias, el borrado es el suyo
  (y el primero recibe un 404). Aceptar una invitación exige que no tenga marca: una que se está
  cancelando ya no se acepta, así nunca sale "cancelada" una invitación aceptada.
- **Los nombres, en la copia de `audit`:** las personas (de `UserJoined`) y las llaves (de
  `ApiKeyCreated`; una llave actúa como `key:<keyId>`). Quien entra de verdad lo firma el relay con
  la propia persona; `publish-users.sh` vuelve a publicar a las que ya estaban sin autor, y de esas
  `audit` solo aprende el nombre (no anota que entraron).
- **Quién firma:** los hitos del sistema y lo de Stripe (`SYSTEM_EVENTS`, en `packages/contracts`)
  salen sin actor en `GET /audit`, aunque el evento lleve a quien subió el archivo (para avisarle).
  La web los firma "El sistema"; una acción de persona sin actor, "Alguien".
- **El nombre del archivo viaja en los eventos** (opcional): el historial dice "borró
  politica.pdf" aunque el documento ya no exista.
- **La web** ("Ajustes → Actividad") escribe una frase por tipo, leyendo los datos con su contrato.
  El tipo viaja como texto: uno que esta versión no conoce (se añadió o se retiró), o unos datos
  que no cumplen, salen como "Otro cambio (<tipo>)" en vez de romper la página.

## Consecuencias

- Una acción cuesta una escritura más si borra algo (apuntar quién antes), y un evento más si antes
  no publicaba nada.
- Las acciones de antes de la fase 4 no tienen actor (o no tienen nombre): salen como "alguien".
- El orden dentro de un mismo segundo no está garantizado: el stream da la hora redondeada al
  segundo, y desempatar con otra cosa cambiaría la clave de una entrada entre reintentos (y la
  duplicaría).
- El historial se borra solo al año (TTL); los nombres, no.
- Un cambio del webhook sin su entrada es posible si EventBridge falla justo entonces: el cambio no
  se deshace por eso (queda en el log).
