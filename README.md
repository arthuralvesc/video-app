# video-app

## Setup

1. `npm install` from the root (also generates the Prisma client).
2. Put the AIStor license in `minio.license` at the root (see ADR 0002).
3. `docker compose up -d --wait` from the root.
4. Once, and after each pull with new migrations: `npm run db:deploy` from `api/`.
5. `npm run dev` from `api/`.
