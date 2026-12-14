// La Lambda `api` de emails: Nest detrás de API Gateway (solo la baja, sin sesión).
import { createNestHandler } from '@answertrail/lambda/nest';

import { AppModule } from '../api/app.module';

export const handler = createNestHandler(AppModule);
