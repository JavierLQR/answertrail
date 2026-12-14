# 0012 · Correos con Brevo: un servicio que solo escucha

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Correos (fase 2); Eventos (`UserInvited`,
`UserJoined`, `UserRemoved`, `QuestionnaireReady`).

## Contexto

Una invitación tiene que llegar al correo de la persona invitada, y quien sube un cuestionario
quiere saber cuándo está listo sin tener la web abierta. Los correos opcionales necesitan una baja
que funcione sin entrar, y los esenciales (la invitación) tienen que salir siempre.

## Decisión

- **`emails` solo escucha eventos y nadie lo llama.** Guarda su propia copia de los contactos (de
  `UserJoined` y `UserRemoved`) y manda la invitación (`UserInvited`) y el aviso de cuestionario
  listo (`QuestionnaireReady`, a quien lo subió).
- **`accounts` gana su relay** (el outbox): un `INVITE#` nuevo (o renovado) publica `UserInvited`
  con los nombres de quien invita y de la empresa; un `USER#` nuevo, `UserJoined`; uno borrado,
  `UserRemoved`. `scripts/publish-users.sh` publica las personas que ya existían.
- **Brevo por su API REST**, con `fetch` (un solo endpoint no pide un SDK). En dev va en sandbox:
  Brevo valida el correo y no lo entrega. Sin claves, todo funciona y cada correo queda apuntado
  como `SKIPPED no-key`.
- **Una vez por evento:** cada correo se reserva antes de enviarse (`SEND#<eventId>`), se manda con
  una clave de idempotencia fija para el evento (`idempotencyKey`, un UUID: Brevo no procesa dos
  veces la misma en 30 minutos) y se apunta cómo acabó (`SENT`, `SANDBOX`, `SKIPPED` con su motivo
  o `FAILED`). Una reserva abandonada más de 2 minutos se retoma. Un error pasajero de Brevo (408,
  429, 5xx, un timeout) suelta la reserva y el evento espera 1 min, 2 min, 4 min… (hasta 1 hora,
  10 intentos); cualquier otro 4xx se apunta `FAILED` (con aviso en el log) y no se reintenta. Si
  Brevo aceptó el correo y apuntarlo falla, la reserva no se suelta *(tras la revisión de la fase
  2)*.
- **Contactos en orden:** quitar a alguien deja una lápida (sin sus datos, con TTL): un
  `UserJoined` que llegue tarde no lo vuelve a dar de alta. Un `QuestionnaireReady` que llega antes
  que el `UserJoined` de quien lo subió espera una vez (2 minutos).
- **La baja:** el enlace lleva un token firmado (HMAC-SHA256 con un secreto de SSM). GET enseña un
  botón y POST da de baja, también el de un clic de los clientes de correo (RFC 8058, con la
  cabecera `List-Unsubscribe-Post`). Solo apaga los opcionales.
- **Plantillas en el repo**, con tests: los nombres se escapan y el asunto va en una sola línea.

## Consecuencias

- Un correo de un evento sale una sola vez aunque el evento llegue repetido. Si la Lambda muere
  justo después de que Brevo lo acepte, la reserva se retoma a los 2 minutos o más, y la clave de
  idempotencia evita el segundo envío mientras Brevo la recuerde (30 minutos).
- `emails` no sabe de cuestionarios ni de empresas más allá de lo que traen los eventos: si Brevo
  se cae, los eventos esperan en su cola (unas 4 horas, 10 intentos) y después van a su DLQ, con
  su alarma.
- **Por comprobar con una clave de verdad:** Brevo dice que añade su propia cabecera
  `List-Unsubscribe` a los correos transaccionales y que no admite cabeceras estándar en
  `headers`. Si Gmail usara la suya, darse de baja desde Gmail bloquearía la dirección en Brevo y
  dejarían de llegarle también las invitaciones (Brevo las daría por enviadas). Nuestro enlace del
  pie solo apaga los opcionales. Se comprueba enviando sin sandbox (`TF_VAR_brevo_sandbox=false`) y
  mirando la cabecera que llega y el registro de Brevo tras darse de baja desde Gmail.
- Los rebotes y las quejas (webhooks de Brevo) y una página de preferencias quedan para más
  adelante.
