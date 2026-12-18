import { BadRequestException, Body, Controller, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { UploadService, type StartedUpload } from './upload.service.js';
import { startUploadSchema } from './upload-rules.js';

@Controller('videos')
export class VideosController {
  constructor(private readonly uploads: UploadService) {}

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
}
