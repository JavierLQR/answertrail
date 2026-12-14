// La Lambda `api` de audit: Nest detrás de API Gateway (GET /audit).
import { createNestHandler } from '@answertrail/lambda/nest';

import { AppModule } from '../api/app.module';

export const handler = createNestHandler(AppModule);
