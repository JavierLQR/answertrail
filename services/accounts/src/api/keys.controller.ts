import type { Principal } from '@answertrail/auth';
import { AdminOnly, CurrentUser } from '@answertrail/auth/nest';
import {
  ApiKeyId,
  type ApiKeyList,
  type CreatedApiKey,
  CreateKeyBody,
} from '@answertrail/contracts';
import { ZodPipe } from '@answertrail/lambda/nest';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';

import { createKey, deleteKey, listKeys } from '../domain/keys';
import { getDeps } from './deps';
import { JwtGuard } from './guard';

/** Las llaves de API de la empresa de quien llama: solo un admin. */
@Controller('keys')
@UseGuards(JwtGuard)
@AdminOnly()
export class KeysController {
  @Get()
  async list(@CurrentUser() user: Principal): Promise<ApiKeyList> {
    return listKeys(user, await getDeps());
  }

  /** La única respuesta que lleva el secreto: que nadie la guarde por el camino. */
  @Post()
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  async create(
    @CurrentUser() user: Principal,
    @Body(new ZodPipe(CreateKeyBody)) body: CreateKeyBody,
  ): Promise<CreatedApiKey> {
    return createKey(user, body, await getDeps());
  }

  @Delete(':keyId')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: Principal,
    @Param('keyId', new ZodPipe(ApiKeyId, 'invalid-id')) keyId: string,
  ): Promise<void> {
    await deleteKey(user, keyId, await getDeps());
  }
}
