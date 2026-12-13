# 0002 · Login con Google y un JWT propio en cookies

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Enfoque 5 y Auth.

## Contexto

Cognito no está en la licencia de LocalStack, y guardar contraseñas obliga a construir "olvidé mi
contraseña". Además, LocalStack no ejecuta los authorizers de API Gateway.

## Decisión

- **Google confirma quién eres.** `accounts` decide de qué empresa eres y firma un JWT ES256 de 15
  minutos, con un refresh token de 7 días que se rota en cada uso.
- **Las dos van en cookies `HttpOnly` y `SameSite=Strict`:** `at_session` con `Path=/` y
  `at_refresh` con `Path=<prefijo>/auth`, que llega al refresh y al logout. Los cuerpos, solo en
  JSON.
- **Cada servicio verifica el JWT con la clave pública,** y solo `accounts` tiene la privada.
- **En desarrollo, la web llega a la API por el proxy de `next dev`.**

## Consecuencias

- Quitar a una persona surte efecto en 15 minutos como mucho.
- Como el refresh token sirve una vez, las pestañas refrescan por turnos (`navigator.locks`), y un
  token ya rotado no borra las cookies de la otra pestaña.
- El login se prueba con `next dev`: Google exige https para cualquier origen que no sea
  `localhost`.
