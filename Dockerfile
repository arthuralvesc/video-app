# API image (ADR 0000): Node 22 with ffmpeg. Built from the root, which owns
# the workspace lockfile. Railway injects PORT; none is baked in.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/ api/
# postinstall runs `prisma generate`.
RUN npm ci -w api
RUN npm run build -w api

FROM node:22-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
# `prisma migrate deploy` (the pre-deploy command) reads prisma.config.ts,
# which reads the settings module; postinstall needs the schema.
COPY package.json package-lock.json ./
COPY api/package.json api/prisma.config.ts api/
COPY api/src/db/schema.prisma api/src/db/
COPY api/src/db/migrations api/src/db/migrations
COPY api/src/lib/settings/settings.ts api/src/lib/settings/
RUN npm ci -w api --omit=dev && npm cache clean --force
COPY --from=build /app/api/dist api/dist
USER node
WORKDIR /app/api
CMD ["node", "dist/app/main"]
