-- CreateEnum
CREATE TYPE "replay_mode" AS ENUM ('DIRECT', 'AGENT');

-- CreateEnum
CREATE TYPE "replay_status" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "replay_failure_kind" AS ENUM ('TIMEOUT', 'CONNECTION', 'BLOCKED', 'HTTP_ERROR', 'AGENT_ERROR');

-- CreateTable
CREATE TABLE "inbox" (
    "id" VARCHAR(24) NOT NULL,
    "name" VARCHAR(80),
    "ingestKey" VARCHAR(32) NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3),
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "requestCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "captured_request" (
    "id" VARCHAR(24) NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "inboxId" VARCHAR(24) NOT NULL,
    "method" VARCHAR(10) NOT NULL,
    "path" VARCHAR(2048) NOT NULL,
    "query" JSONB NOT NULL,
    "headers" JSONB NOT NULL,
    "body" BYTEA,
    "bodySize" INTEGER NOT NULL,
    "contentType" VARCHAR(255),
    "sourceIp" VARCHAR(45) NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "durationMs" INTEGER NOT NULL,

    CONSTRAINT "captured_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "replay_attempt" (
    "id" VARCHAR(24) NOT NULL,
    "requestId" VARCHAR(24) NOT NULL,
    "mode" "replay_mode" NOT NULL,
    "target" VARCHAR(2048) NOT NULL,
    "status" "replay_status" NOT NULL DEFAULT 'PENDING',
    "responseCode" INTEGER,
    "responseBody" VARCHAR(8192),
    "failureKind" "replay_failure_kind",
    "errorMessage" VARCHAR(1024),
    "durationMs" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "replay_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_session" (
    "id" VARCHAR(24) NOT NULL,
    "inboxId" VARCHAR(24) NOT NULL,
    "target" VARCHAR(2048) NOT NULL,
    "label" VARCHAR(80),
    "methods" VARCHAR(10)[],
    "connectedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disconnectedAt" TIMESTAMPTZ(3),

    CONSTRAINT "agent_session_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inbox_ingestKey_key" ON "inbox"("ingestKey");

-- CreateIndex
CREATE INDEX "inbox_expiresAt_idx" ON "inbox"("expiresAt");

-- CreateIndex
CREATE INDEX "captured_request_inboxId_seq_idx" ON "captured_request"("inboxId", "seq" DESC);

-- CreateIndex
CREATE INDEX "captured_request_inboxId_method_seq_idx" ON "captured_request"("inboxId", "method", "seq" DESC);

-- CreateIndex
CREATE INDEX "replay_attempt_requestId_createdAt_idx" ON "replay_attempt"("requestId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "replay_attempt_status_mode_idx" ON "replay_attempt"("status", "mode");

-- CreateIndex
CREATE INDEX "agent_session_inboxId_lastSeenAt_idx" ON "agent_session"("inboxId", "lastSeenAt" DESC);

-- AddForeignKey
ALTER TABLE "captured_request" ADD CONSTRAINT "captured_request_inboxId_fkey" FOREIGN KEY ("inboxId") REFERENCES "inbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "replay_attempt" ADD CONSTRAINT "replay_attempt_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "captured_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_session" ADD CONSTRAINT "agent_session_inboxId_fkey" FOREIGN KEY ("inboxId") REFERENCES "inbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;
