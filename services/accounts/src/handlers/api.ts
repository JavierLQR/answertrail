// La Lambda `api` de accounts: Nest detrás de API Gateway.
import { createNestHandler } from '@answertrail/lambda';

import { AppModule } from '../api/app.module';

export const handler = createNestHandler(AppModule);
