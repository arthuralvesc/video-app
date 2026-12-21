import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { cursorSchema } from './library-rules.js';
import {
  LibraryService,
  type VideoDetails,
  type VideoPage,
} from './library.service.js';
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

@Controller('videos')
export class VideosController {
  constructor(
    private readonly uploads: UploadService,
    private readonly library: LibraryService,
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

  /** Creates the video and returns a URL for every part (UP-1). */
  @Post()
  start(
    @CurrentUser() userId: string,
    @Body() body: unknown,
  ): Promise<StartedUpload> {
    const parsed = startUploadSchema.safeParse(body);
    if (!parsed.success) {
      // Field names only: the message never echoes a value such as the title.
      const fields = [
        ...new Set(parsed.error.issues.map((i) => i.path.join('.'))),
      ];
      throw new BadRequestException(`Invalid fields: ${fields.join(', ')}`);
    }
    return this.uploads.start(userId, parsed.data);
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
}
