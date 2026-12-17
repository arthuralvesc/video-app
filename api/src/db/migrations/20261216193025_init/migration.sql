-- pgvector, for the embedding tables that later migrations add (ADR 0001).
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
CREATE TYPE "VideoState" AS ENUM ('PENDING_UPLOAD', 'UPLOADED', 'PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "Stage" AS ENUM ('NORMALIZE', 'EXTRACT_AUDIO', 'TRANSCRIBE', 'ENRICH', 'EMBED');

-- CreateEnum
CREATE TYPE "StageState" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateTable
CREATE TABLE "Video" (
    "id" UUID NOT NULL,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "state" "VideoState" NOT NULL DEFAULT 'PENDING_UPLOAD',
    "language" TEXT,
    "durationMs" INTEGER,
    "sizeBytes" BIGINT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "playbackKey" TEXT,
    "audioKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Video_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoStage" (
    "videoId" UUID NOT NULL,
    "stage" "Stage" NOT NULL,
    "state" "StageState" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VideoStage_pkey" PRIMARY KEY ("videoId","stage")
);

-- CreateIndex
CREATE INDEX "Video_ownerId_idx" ON "Video"("ownerId");

-- AddForeignKey
ALTER TABLE "VideoStage" ADD CONSTRAINT "VideoStage_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "Video"("id") ON DELETE CASCADE ON UPDATE CASCADE;
