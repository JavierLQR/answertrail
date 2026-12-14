import { Module } from '@nestjs/common';

import { QuestionnairesController } from './questionnaires.controller';

@Module({ controllers: [QuestionnairesController] })
export class AppModule {}
