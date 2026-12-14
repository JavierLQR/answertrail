import type { Principal } from '@answertrail/auth';
import { CurrentUser } from '@answertrail/auth/nest';
import {
  CreateQuestionnaireUploadBody,
  ListQuestionnairesQuery,
  type QuestionnaireDetail,
  QuestionnaireId,
  type QuestionnaireList,
  type QuestionnaireUploadTicket,
} from '@answertrail/contracts';
import { ZodPipe } from '@answertrail/lambda/nest';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import {
  cancelUpload,
  getQuestionnaire,
  listQuestionnaires,
  startUpload,
} from '../domain/questionnaires';
import { getDeps } from './deps';
import { JwtGuard } from './guard';

/** Los cuestionarios de la empresa de quien llama: todas las rutas exigen sesión. */
@Controller('questionnaires')
@UseGuards(JwtGuard)
export class QuestionnairesController {
  /** Crea el cuestionario y devuelve el permiso para subir su archivo directo a S3. */
  @Post('uploads')
  @HttpCode(201)
  async upload(
    @CurrentUser() user: Principal,
    @Body(new ZodPipe(CreateQuestionnaireUploadBody)) body: CreateQuestionnaireUploadBody,
  ): Promise<QuestionnaireUploadTicket> {
    return startUpload(user, body, await getDeps());
  }

  @Get()
  async list(
    @CurrentUser() user: Principal,
    @Query(new ZodPipe(ListQuestionnairesQuery, 'invalid-query')) query: ListQuestionnairesQuery,
  ): Promise<QuestionnaireList> {
    return listQuestionnaires(user, query.cursor, await getDeps());
  }

  @Get(':id')
  async get(
    @CurrentUser() user: Principal,
    @Param('id', new ZodPipe(QuestionnaireId, 'invalid-id')) id: string,
  ): Promise<QuestionnaireDetail> {
    return getQuestionnaire(user, id, await getDeps());
  }

  /** Cancela una subida que no llegó a S3 (solo si sigue esperando su archivo). */
  @Delete(':id')
  @HttpCode(204)
  async cancel(
    @CurrentUser() user: Principal,
    @Param('id', new ZodPipe(QuestionnaireId, 'invalid-id')) id: string,
  ): Promise<void> {
    await cancelUpload(user, id, await getDeps());
  }
}
