import type { Prisma } from '../../db/generated/client.js';

/** The videos this user may see: every ready one, and their own in any state
 * (AC-2, AC-3). The only definition of the visibility rule. It holds an `OR`,
 * so combine it with other filters under `AND`. */
export function visibleTo(userId: string) {
  return {
    OR: [{ state: 'READY' }, { ownerId: userId }],
  } satisfies Prisma.VideoWhereInput;
}
