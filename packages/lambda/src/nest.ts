// Lo que necesita Nest, aparte del índice: así una Lambda sin Nest (un worker, un authorizer) no lo
// arrastra a su bundle. Uso: import { createNestHandler } from '@answertrail/lambda/nest'.
export { createNestHandler } from './nest-handler';
export { ZodPipe } from './zod.pipe';
