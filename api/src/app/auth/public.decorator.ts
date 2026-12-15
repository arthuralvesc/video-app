import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';

/** Marks a route that needs no sign-in (ADR 0008: only the health check). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
