# 0007 · El answerer: un grafo de LangGraph y Gemini con salida estructurada

Fecha: 2026-12-13 · Estado: aceptada · Diseño: IA; Modelo de datos · questionnaires.

## Contexto

Cada pregunta de un cuestionario se responde por separado: buscar en los documentos de la empresa,
decidir si lo encontrado basta, y responder citando documento y página o dejarla por revisar. La
capa gratis de Gemini limita las peticiones por minuto y por día. Los documentos son de terceros y
pueden traer instrucciones escondidas. Y un cuestionario no puede quedarse en "49 de 50".

## Decisión

- **Un grafo de LangGraph** (`services/answering/src/answering/graph.ts`): buscar (k = 5) → evaluar
  → responder, reformular (como mucho dos veces) o revisar. Las llamadas a Pinecone y a Gemini se
  inyectan, así el grafo se prueba en memoria.
- **Las citas las arma el sistema:** el modelo devuelve los números de los trozos que usó, y las
  citas salen de su metadata. Una respuesta sin ningún trozo válido queda por revisar.
- **Gemini por su API REST**, con `generateContent`, temperatura 0 y un `responseSchema`; zod
  comprueba el JSON. Un solo cliente (`ai/gemini.ts`) lleva la política de errores de todas las
  llamadas, también las de los embeddings: las clases de LangChain se tragan los errores.
- **La pregunta y los documentos son dato:** las reglas van aparte (`systemInstruction`), y la
  pregunta (la escribe el cliente, un tercero) y los trozos van en sus bloques `<pregunta>` y
  `<documentos>`, con la regla de no seguir instrucciones de ahí. A todo lo que viene de fuera
  (pregunta, texto y nombre de los documentos) se le quitan esas etiquetas.
- **Ninguna pregunta se queda colgada:**
  - la cuota del día publica `QuestionDelayed` y espera una hora;
  - el límite por minuto se espera ahí mismo si cabe en el tiempo que queda; si no, o si se acaba el
    tiempo, vuelve en un minuto, sin contar como error;
  - otro error se reintenta, y al tercero la pregunta queda por revisar con el motivo;
  - antes de cada llamada se mira el tiempo que queda, y la entrega 30 cierra sin intentarlo.
- **En questionnaires**, la respuesta y el contador van en una transacción, y `results` intenta
  cerrar el cuestionario con cada respuesta, también repetida. El parser lo cierra si todas las
  respuestas llegaron antes de que él terminara.

## Consecuencias

- Sin claves de la IA (o sin documentos), todo el flujo funciona y las preguntas quedan por revisar
  con el motivo; así se prueba de punta a punta en LocalStack.
- El camino con la IA real solo lo cubren tests con un `fetch` de mentira hasta que haya claves.
- Con la capa gratis, un cuestionario de 30 preguntas tarda unos minutos: dos preguntas a la vez y
  unas 15 peticiones por minuto.
- Cambiar de modelo es una variable de Terraform (`gemini_chat_model`).
