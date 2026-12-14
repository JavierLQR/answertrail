// La Lambda `api` de billing: Nest detrás de API Gateway. El cuerpo crudo se guarda porque la firma
// de un webhook de Stripe se comprueba sobre él, byte a byte.
import { createNestHandler } from '@answertrail/lambda/nest';

import { AppModule } from '../api/app.module';

export const handler = createNestHandler(AppModule, { rawBody: true });
