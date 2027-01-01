import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import type { z } from 'zod';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { cursorSchema, editVideoSchema } from './library-rules.js';
import {
  LibraryService,
  type VideoDetails,
  type VideoPage,
} from './library.service.js';
import { RetryService } from './retry.service.js';
import {
  UploadService,
  type CompletedUpload,
  type ResumedUpload,
  type StartedUpload,
} from './upload.service.js';
import { startUploadSchema } from './upload-rules.js';

/** A malformed id names no video: 404, not 400. */
const videoId = new ParseUUIDPipe({
  exceptionFactory: () => new NotFoundException(),
});

/** The parsed body, or 400 with the names of the invalid known fields. It never
 * echoes a value, such as the title, or an unknown key. */
function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  // Issues with the body as a whole, such as an unknown key, have no path.
  const fields = new Set(
    parsed.error.issues.map((i) => i.path.join('.')).filter(Boolean),
  );
  throw new BadRequestException(
    fields.size ? `Invalid fields: ${[...fields].join(', ')}` : 'Invalid body',
  );
}

@Controller('videos')
export class VideosController {
  constructor(
    private readonly uploads: UploadService,
    private readonly library: LibraryService,
    private readonly retries: RetryService,
  ) {}

  /** Ready videos and the caller's own, newest first (AC-2, AC-3). */
  @Get()
  list(
    @CurrentUser() userId: string,
    @Query('cursor') cursor: unknown,
  ): Promise<VideoPage> {
    const parsed = cursorSchema.optional().safeParse(cursor);
    if (!parsed.success) throw new BadRequestException('Invalid cursor');
    return this.library.list(userId, parsed.data);
  }

  /** One video's details, if the caller may see it (AC-2, AC-3). */
  @Get(':id')
  get(
    @CurrentUser() userId: string,
    @Param('id', videoId) id: string,
  ): Promise<VideoDetails> {
    return this.library.get(userId, id);
  }

  /** Edits the title, the description or both; owner only (AC-4, AC-5). */
  @Patch(':id')
  edit(
    @CurrentUser() userId: string,
    @Param('id', videoId) id: string,
    @Body() body: unknown,
  ): Promise<VideoDetails> {
    return this.library.edit(userId, id, parseBody(editVideoSchema, body));
  }

  /** Creates the video and returns a URL for every part (UP-1). */
  @Post()
  start(
    @CurrentUser() userId: string,
    @Body() body: unknown,
  ): Promise<StartedUpload> {
    return this.uploads.start(userId, parseBody(startUploadSchema, body));
  }

  /** The stored parts and URLs for the missing ones (UP-5). */
  @Get(':id/upload')
  resume(
    @CurrentUser() userId: string,
    @Param('id', videoId) id: string,
  ): Promise<ResumedUpload> {
    return this.uploads.resume(userId, id);
  }

  /** Assembles the parts and checks the real size (UP-2, UP-6). */
  @Post(':id/complete')
  @HttpCode(200)
  complete(
    @CurrentUser() userId: string,
    @Param('id', videoId) id: string,
  ): Promise<CompletedUpload> {
    return this.uploads.complete(userId, id);
  }

  /** Restarts a failed video at its failed stage; owner only (AC-4, FR-4). */
  @Post(':id/retry')
  @HttpCode(200)
  retry(
    @CurrentUser() userId: string,
    @Param('id', videoId) id: string,
  ): Promise<VideoDetails> {
    return this.retries.retry(userId, id);
  }
}
