# 0010 · Roles y llaves de API: el sistema de un cliente entra con su llave y solo lee

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Auth (roles, `system`, `POST /auth/token`); Modelo
de datos · accounts (A2–A4).

## Contexto

Hasta ahora solo entraban personas, con Google. Una empresa quiere además que su propio sistema (un
ERP, una herramienta de compras) se lleve los cuestionarios aprobados sin que nadie los descargue a
mano, y que un admin gestione quién entra.

## Decisión

- **Tres roles.** `admin` y `member` son personas (`MemberRole`); `system` es el JWT de una llave
  (`Role` = los tres). Un USER#, una invitación o `GET /me` nunca pueden ser `system`.
- **El guard niega por defecto.** Una llave solo pasa por las rutas marcadas con `@AllowSystem()`:
  listar, ver y exportar cuestionarios, y de ellos solo los aprobados (la lista se queda con los
  aprobados; el detalle o la exportación de otro, 403 `questionnaire-not-approved`). Lo demás le
  responde 403 `forbidden`. Equipo, llaves y webhook llevan `@AdminOnly()`.
- **Equipo y llaves miran la tabla, no solo el JWT** *(tras la revisión del paso 7)*: `accounts` lee
  a quien llama y exige que siga siendo admin, así un admin quitado o rebajado no crea, en los
  minutos que le quedan a su JWT, llaves o invitaciones que durarían más que él. Quitar a alguien
  comprueba en la misma transacción que quien quita sigue siendo admin: dos admins que se quitan a
  la vez no dejan la empresa sin ninguno. Cada llave guarda quién la creó.
- **La llave:** `at_` y 32 bytes al azar (base64url). Se enseña una sola vez; en la tabla quedan su
  sha256 (`KEYHASH#`, para encontrar la empresa) y su principio (`at_ab12…`, para reconocerla).
  `KEY#` y `KEYHASH#` se escriben y se borran en una transacción.
- **El canje:** `POST /auth/token` con `x-api-key` devuelve en el cuerpo un JWT `system` de 15
  minutos (`userId: key:<keyId>`), sin refresh. Se manda en `Authorization: Bearer`.
- **El equipo:** invitar crea `INVITE#` y la ficha `EMAIL#` (sin `userId`, con `expiresAt` a 7
  días) en una transacción; el email es único entre personas e invitaciones vigentes. Entrar con
  Google con un email invitado acepta la invitación en otra transacción (la ficha pasa a ser de una
  persona, sin `expiresAt`). Una caducada no entra (403 `invite-expired`) y se puede repetir.

## Consecuencias

- Si se filtra la llave de un cliente, solo sirve para leer y exportar sus cuestionarios
  aprobados; no ve borradores, no sube, no aprueba y no toca el equipo, las llaves ni el webhook.
- Borrar una llave o quitar a una persona corta el siguiente canje o refresco al momento, pero un
  JWT ya emitido vive sus 15 minutos en los demás servicios (no consultan a `accounts` en cada
  petición): una persona quitada puede seguir leyendo, o cambiar el webhook si era admin, durante
  ese rato. Lo que crearía accesos nuevos (equipo y llaves) ya lo comprueba `accounts`.
- Cada servicio con API necesita los contratos nuevos desplegados: uno antiguo trata un JWT
  `system` como inválido (401) en vez de prohibido (403).
- Los correos de invitación llegan en la fase 2: hasta entonces, el admin avisa a la persona.
