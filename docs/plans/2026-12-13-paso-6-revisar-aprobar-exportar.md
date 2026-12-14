# Paso 6 · Revisar, aprobar y exportar: plan de implementación

> **Para agentes:** sub-skill obligatoria: superpowers:subagent-driven-development (recomendada) o
> superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas
> (`- [ ]`) para seguir el avance.

**Objetivo:** que una persona corrija o acepte las preguntas que la IA dejó por revisar, apruebe el
cuestionario cuando no queda ninguna, y descargue el Excel respondido.

**Arquitectura:**
- `questionnaires` gana tres rutas:
  - `PATCH /questionnaires/{id}/questions/{questionId}`: guarda la respuesta de una persona; la
    pregunta pasa a `REVIEWED` y, si estaba por revisar, el contador `toReview` baja uno, en la
    misma transacción;
  - `POST /questionnaires/{id}/approve`: `READY` → `APPROVED`, solo sin nada por revisar; el relay
    publica `QuestionnaireApproved`;
  - `POST /questionnaires/{id}/export`: arma el Excel (el original con tres columnas más), lo deja
    en S3 y devuelve una URL de descarga.
- El parser guarda dónde estaban las preguntas (la hoja y la fila de la cabecera), para escribir
  las columnas nuevas en su sitio.
- `notifications/live` también avisa de `QuestionnaireApproved`. El webhook al aprobar es del paso
  7.
- La web: corregir y aceptar en la tabla, "Aprobar" y "Descargar Excel".

**Stack:** lo de siempre (`exceljs` para escribir el Excel, POST/GET prefirmados de S3).

**Spec:** [docs/design/2026-12-13-answertrail.md](../design/2026-12-13-answertrail.md): Flujos
(Revisar, aprobar y exportar); Archivos (Exportación); Modelo de datos · `questionnaires` (Q3, Q5,
Q6); Rutas; Pantallas; Eventos (`QuestionnaireApproved`).

## Alcance

**Entra:** lo de arriba, con sus contratos, su infra y sus tests.

**Queda para después:** el webhook de `QuestionnaireApproved` y el rol `system` (paso 7);
regenerar una sola respuesta (más adelante).

## Antes de empezar

- El ensayo (4567) sigue arriba con todos los servicios y soketi.
- **Commits:** ninguno hasta terminar todas las fases.

## Global Constraints

- Las de los pasos anteriores, más:
- **Corregir o aceptar** (`PATCH`, cuerpo `{ answer }`, de 1 a 4.000 caracteres tras quitar los
  espacios):
  - vale para una pregunta con resultado (`ANSWERED`, `TO_REVIEW` o `REVIEWED`) de un cuestionario
    en `ANSWERING` o `READY`;
  - la pregunta pasa a `REVIEWED`, con la respuesta, `reviewedBy`, `reviewedAt` y sin motivo; sus
    citas se quedan;
  - si estaba en `TO_REVIEW`, `toReview` baja uno en la misma transacción;
  - responde la pregunta guardada.
  - Errores: 404 `question-not-found` (no existe, es de otra empresa o aún no tiene resultado),
    409 `questionnaire-approved` (ya aprobado), 409 `question-changed` (cambió mientras tanto:
    vuelve a cargar).
- **Aprobar:** `READY` y `toReview = 0` → `APPROVED`, con `approvedBy` y `approvedAt`. Errores:
  404 `questionnaire-not-found`, 409 `questions-to-review` (quedan por revisar), 409
  `questionnaire-not-ready` (otro estado). Repetirlo sobre uno ya aprobado responde lo mismo que
  la primera vez (200).
- **`QuestionnaireApproved { questionnaireId }`:** lo publica el relay al pasar a `APPROVED`, con
  `actorId` = quien aprobó.
- **Exportar** (en `READY` o `APPROVED`; si no, 409 `questionnaire-not-ready`):
  - el original (Excel o CSV) como `.xlsx`, con tres columnas a la derecha de las que tenía:
    "Respuesta", "Evidencia" (`politica.pdf · pág. 3; iso.pdf · pág. 7`) y "Estado"
    ("Respondida", "Por revisar" o "Revisada");
  - los títulos van en la fila de la cabecera, si la había; cada respuesta, en la fila de su
    pregunta;
  - se guarda en `companies/<c>/questionnaires/<id>/export.xlsx` y se responde
    `{ url, expiresAt }`, una URL de descarga de 15 minutos con el nombre
    `<nombre original sin extensión>-respondido.xlsx`.
- **Dónde estaban las preguntas:** el parser guarda en la cabecera `sheet` (el número de la hoja,
  desde 0) y `headerRow` (la fila de la cabecera, desde 1; 0 si no había). Los cuestionarios
  anteriores, sin esos datos, usan la primera hoja y sin títulos.
- **Web:**
  - en cada pregunta con resultado, "Corregir" abre la respuesta para editarla;
  - en las que están por revisar con un borrador, "Aceptar" lo guarda tal cual;
  - "Aprobar" se habilita en `READY` sin nada por revisar;
  - "Descargar Excel", en `READY` o `APPROVED`.

## Review Focus

1. **Dos personas corrigen la misma pregunta por revisar a la vez:** `toReview` baja una sola vez.
   Test: Tarea 2.
2. **Corregir la pregunta de otra empresa** (con su id): 404, y nada cambia. Tests: Tareas 2 y 6.
3. **Aprobar con una pregunta todavía por revisar**, o mientras se responde: 409, y no sale
   `QuestionnaireApproved`. Tests: Tareas 3 y 6.
4. **Exportar un CSV** (con ";" y Windows-1252): sale un `.xlsx` con sus preguntas y las tres
   columnas. Test: Tarea 4.
5. **Una respuesta con comas, comillas o saltos de línea** llega igual al Excel exportado. Test:
   Tarea 4.

---

### Task 1: contratos

- `http/questionnaires.ts`: `ReviewQuestionBody` (`{ answer }`), `ExportTicket`
  (`{ url, expiresAt }`); `QuestionView` gana `reviewedBy` y `reviewedAt` (o `null`);
  `QuestionnaireView` gana `approvedBy` y `approvedAt` (o `null`).
- `events/questionnaires.ts`: `QuestionnaireApproved { questionnaireId }`, registrado.
- Tests: el cuerpo vacío o de más de 4.000 no vale; el evento se valida.

### Task 2: corregir y aceptar

- Almacén: `reviewQuestion(ref, questionId, answer, by, now)` — lee la pregunta y escribe con una
  transacción condicionada a lo leído (estado y empresa de la pregunta; cabecera en `ANSWERING` o
  `READY`), que baja `toReview` si estaba en `TO_REVIEW`. Devuelve la pregunta guardada, o el
  motivo (`not-found`, `approved`, `changed`).
- Lógica `reviewQuestion(user, id, questionId, body, deps)` y la ruta.
- Tests:
  - con fakes: los tres estados de origen, una sin resultado (404), de otra empresa (404), un
    cuestionario aprobado (409);
  - de integración del almacén: dos a la vez sobre la misma por revisar → una gana y `toReview`
    baja uno; de otra empresa no toca nada.

### Task 3: aprobar

- Almacén: `approveQuestionnaire(ref, by, now)`, condicionado a `READY` y `toReview = 0`; si
  falla, lee la cabecera para el motivo. Relay: `READY → APPROVED` → `QuestionnaireApproved`, con
  `actorId` = `approvedBy`.
- `notifications/live`: `QuestionnaireApproved` → aviso de cuestionario `APPROVED` (la regla gana
  el tipo).
- Tests: con fakes (los tres resultados y la repetición); el relay; de integración del almacén; el
  aviso de `live`.

### Task 4: exportar

- `domain/export.ts`: `buildExport(original, format, layout, questions)` → `Uint8Array` (xlsx),
  con `exceljs`. Lee el original igual que el parser (la misma decodificación y el mismo separador
  para el CSV).
- El parser guarda `sheet` y `headerRow` (con `startAnswering`).
- Lógica `exportQuestionnaire(user, id, deps)`: comprueba el estado, lee el original y las
  preguntas, escribe `export.xlsx` y firma la URL de descarga (con la dirección que ve el
  navegador, como las subidas).
- Tests:
  - `buildExport` con un Excel con título y cabecera en la fila 2 (los títulos van en la 2, las
    respuestas en su fila);
  - un CSV con ";" en Windows-1252;
  - una respuesta con comas, comillas y saltos de línea;
  - la evidencia y el estado;
  - un cuestionario sin `sheet`/`headerRow` (de antes);
  - la lógica con fakes (409 en `ANSWERING`).

### Task 5: la web

- `features/questionnaires`: "Corregir" (un `textarea` en la fila, "Guardar" y "Cancelar"),
  "Aceptar" en las por revisar con borrador, "Aprobar" y "Descargar Excel"; los errores con su
  texto ("Alguien la cambió mientras tanto: recarga").
- Al guardar, la caché se pone al día con la respuesta del `PATCH` (la pregunta y el contador).
- Tests: la lógica de la caché tras corregir (la pregunta, y `toReview` solo si estaba por
  revisar) y el nombre del archivo descargado.

### Task 6: infra, punta a punta, CI y documentación

- Infra: la API de questionnaires puede `TransactWriteItems` (sus `UpdateItem`), escribir y leer
  `export.xlsx`, y tiene más memoria (1.024 MB) para el Excel.
- `test/api.int.spec.ts`: subir → `READY` con 3 por revisar → corregir dos y aceptar una →
  `toReview` 0 → aprobar (sale `QuestionnaireApproved`) → exportar → descargar el Excel y leerlo:
  las tres columnas, en su fila. Aislamiento: otra empresa no corrige, ni aprueba, ni exporta
  (404).
- README (estado: paso 6), ADR 0009 (el Excel exportado: el original más tres columnas), el
  diseño.
- Verificación completa: `check`, `test:int` de los cinco servicios, `act`, las DLQs vacías y la
  prueba en Chromium (corregir, aprobar y descargar).
