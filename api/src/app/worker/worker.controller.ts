import { Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { WorkerService } from './worker.service.js';

/** No sign-in: it takes no input, and the worker has no public address. */
@Controller('wake')
export class WorkerController {
  constructor(@Inject(WorkerService) private readonly worker: WorkerService) {}

  @Post()
  @HttpCode(202)
  wake(): void {
    this.worker.wake();
  }
}
