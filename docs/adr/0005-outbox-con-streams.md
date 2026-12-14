# 0005 · Outbox con DynamoDB Streams y un relay por servicio

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Enfoques 1 y 2.

## Contexto

Un servicio que guarda algo y además avisa por EventBridge puede guardar y morir antes de avisar, o
avisar de algo que no llegó a guardar. EventBridge Pipes, que haría de puente desde el stream, no
está en la licencia de LocalStack.

## Decisión

- **Quien escribe en la tabla no avisa a nadie.** El stream de la tabla (`NEW_AND_OLD_IMAGES`)
  despierta a una Lambda `relay`, que publica los eventos.
- **Cada relay es `createRelay(reglas)`** (`@answertrail/contracts/bus`):
  - el servicio solo dice qué cambio publica qué evento;
  - `createRelay` pone el sobre, valida `data` contra su contrato y publica en orden.
- **Fallos parciales:** si un registro falla, el relay lo devuelve como fallido y AWS reintenta
  desde él, sin repetir los anteriores.
- **El módulo `stream-relay`:**
  - parte el lote en dos si falla entero;
  - lo intenta 10 veces como mucho;
  - deja en una DLQ la referencia de lo que no sale, y la DLQ dispara una alarma.

## Consecuencias

- **Entrega "al menos una vez":** un reintento puede repetir un evento. Por eso el `eventId` sale
  del registro del stream y es el mismo en cada reintento, y los consumidores son idempotentes.
- **Un evento sale aunque el servicio muera justo después de escribir.**
- **Un registro que nunca se publica no para el stream para siempre:** acaba en la DLQ, con su
  alarma. Ojo: la DLQ de un stream no guarda el registro, solo dónde está (el shard y los números de
  secuencia), y el stream lo guarda 24 horas. Hay que mirarlo a tiempo para volver a publicarlo.
