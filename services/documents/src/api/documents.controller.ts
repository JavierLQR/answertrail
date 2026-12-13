import type { Principal } from '@answertrail/auth';
import { CurrentUser } from '@answertrail/auth/nest';
import {
  CreateUploadBody,
  DocumentId,
  type DocumentList,
  type DocumentView,
  ListDocumentsQuery,
  type UploadTicket,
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

import { deleteDocument, getDocument, listDocuments, startUpload } from '../domain/documents';
import { getDeps } from './deps';
import { JwtGuard } from './guard';

/** Los documentos de la empresa de quien llama: todas las rutas exigen sesión. */
@Controller('documents')
@UseGuards(JwtGuard)
export class DocumentsController {
  /** Crea el documento y devuelve el permiso para subir su PDF directo a S3. */
  @Post('uploads')
  @HttpCode(201)
  async upload(
    @CurrentUser() user: Principal,
    @Body(new ZodPipe(CreateUploadBody)) body: CreateUploadBody,
  ): Promise<UploadTicket> {
    return startUpload(user, body, await getDeps());
  }

  @Get()
  async list(
    @CurrentUser() user: Principal,
    @Query(new ZodPipe(ListDocumentsQuery, 'invalid-query')) query: ListDocumentsQuery,
  ): Promise<DocumentList> {
    return listDocuments(user, query.cursor, await getDeps());
  }

  @Get(':id')
  async get(
    @CurrentUser() user: Principal,
    @Param('id', new ZodPipe(DocumentId, 'invalid-id')) id: string,
  ): Promise<DocumentView> {
    return getDocument(user, id, await getDeps());
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: Principal,
    @Param('id', new ZodPipe(DocumentId, 'invalid-id')) id: string,
  ): Promise<void> {
    await deleteDocument(user, id, await getDeps());
  }
}
