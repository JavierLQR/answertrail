// La Lambda `api` de usage: Nest detrás de API Gateway (GET /usage).
import { createNestHandler } from '@answertrail/lambda/nest';

import { AppModule } from '../api/app.module';

export const handler = createNestHandler(AppModule);
