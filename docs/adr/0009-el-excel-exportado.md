# 0009 · El Excel exportado: el original del cliente con tres columnas más

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Archivos (Exportación); Modelo de datos ·
questionnaires (Q3, Q5, Q6).

## Contexto

El cliente mandó su cuestionario en su propio formato (columnas, títulos, hojas de instrucciones).
Lo que espera de vuelta es ese mismo archivo, respondido, y no un informe nuevo que tenga que copiar
a mano. Antes de devolverlo, una persona revisa lo que la IA dejó por revisar y aprueba.

## Decisión

- **Revisar:** `PATCH /questionnaires/{id}/questions/{questionId}` guarda la respuesta de una
  persona (corregida, o el borrador aceptado tal cual). La pregunta pasa a `REVIEWED`. Si estaba
  por revisar, `toReview` baja uno en la misma transacción, condicionada a lo que se leyó: dos
  personas a la vez no lo bajan dos veces.
- **Nadie pisa a nadie sin saberlo:** la web manda en qué versión se basa (`basedOn`, el
  `reviewedAt` que veía). Si otra persona la corrigió después de que esta cargara la página, la API
  responde 409 y la web trae la versión nueva sin perder lo escrito.
- **Aprobar:** solo en `READY` y sin nada por revisar. El relay publica `QuestionnaireApproved`
  (el webhook llega en el paso 7). Aprobado, ya no se corrige.
- **Exportar:** el original, tal cual, con "Respuesta", "Evidencia" (`politica.pdf · pág. 3`) y
  "Estado" a la derecha de sus columnas. Los títulos van en la fila de su cabecera, y cada respuesta
  en la fila de su pregunta. Por eso el parser guarda en qué hoja y en qué fila estaba la cabecera.
- **Un CSV sale como `.xlsx`**, leído igual que al recibirlo (mismo separador y misma
  codificación).
- **El archivo se arma en la API**, se guarda en S3 (`export.xlsx`) y se descarga con una URL
  firmada de 15 minutos, con el nombre `<original>-respondido.xlsx`.

## Consecuencias

- El cliente recibe su propio documento: no hay que mapear columnas a mano.
- Armar el Excel dentro de la petición vale para los tamaños del producto (5 MB y 500 preguntas):
  un archivo de 5 MB pidió ~5 s y ~900 MB con un solo núcleo. Por eso la API de questionnaires
  tiene 1.769 MB (una vCPU entera) y 29 s (el límite de API Gateway). Con archivos mucho más
  grandes habría que hacerlo en segundo plano, en una Lambda propia.
- Las tres columnas van tras la última celda con valor (no cuentan las de solo formato ni las
  tapadas por una combinación); si no caben en la hoja, la API lo dice (422).
- Los cuestionarios leídos antes de este paso no guardaron su cabecera: al exportar se vuelve a
  buscar en el original, igual que al leerlo.
- exceljs reescribe el libro y no conserva todo: los gráficos y las tablas dinámicas se pierden. El
  exportado es una copia de trabajo con las respuestas; el cliente sigue teniendo su original.
