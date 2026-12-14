// Lo que habla con AWS (EventBridge, SQS), aparte del índice: la web importa los contratos sin cargar
// el SDK. Uso: import { createRelay } from '@answertrail/contracts/bus'.
export { type Delivery, onEvent } from './consumer';
export { type EventBridgeLike, publish } from './publish';
export { createRelay, type StreamChange } from './relay';
