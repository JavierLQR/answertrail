import { Module } from '@nestjs/common';

import { AuthController } from './auth.controller';
import { KeysController } from './keys.controller';
import { MeController } from './me.controller';
import { TeamController } from './team.controller';

@Module({ controllers: [AuthController, MeController, TeamController, KeysController] })
export class AppModule {}
