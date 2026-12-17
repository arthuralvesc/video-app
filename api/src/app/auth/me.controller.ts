import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from './current-user.decorator.js';

/** Lets a client check its token: returns only the caller's own Clerk user ID. */
@Controller('me')
export class MeController {
  @Get()
  me(@CurrentUser() userId: string): { userId: string } {
    return { userId };
  }
}
