// La Lambda `api` de accounts: Nest detrás de API Gateway.
import { createNestHandler } from '@answertrail/lambda/nest';

import { AppModule } from '../api/app.module';

export const handler = createNestHandler(AppModule);
