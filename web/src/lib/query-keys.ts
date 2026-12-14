// Las claves de la caché que comparten varias partes de la web: las features que las cargan y los
// avisos en vivo, que las ponen al día (una feature no importa otra: por eso viven aquí).
export const DOCUMENTS_KEY = ['documents'];
export const QUESTIONNAIRES_KEY = ['questionnaires'];
/** Cuelga de la de la lista: invalidar la lista sin `exact` refresca también los cuestionarios. */
export const questionnaireKey = (id: string) => [...QUESTIONNAIRES_KEY, id];
/** El avance del indexado de un documento: solo lo escriben los avisos en vivo. */
export const liveProgressKey = (documentId: string) => ['live-progress', documentId];
/** El uso del mes (GET /usage): lo pide la página del plan y lo refresca el aviso del 80 %. */
export const USAGE_KEY = ['usage'];
