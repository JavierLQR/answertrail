// Lo que habla con EventBridge, aparte del índice: la web importa los contratos sin cargar el SDK.
// Uso: import { createRelay } from '@answertrail/contracts/bus'.
export { createRelay, type StreamChange } from './relay';
