-- AlterTable
ALTER TABLE "applications" ADD COLUMN     "seoAutoPublish" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "seoAutoWrite" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "seoPagesPerWeek" INTEGER NOT NULL DEFAULT 2,
ADD COLUMN     "seoPathPrefix" TEXT NOT NULL DEFAULT '/guides',
ADD COLUMN     "websiteUrl" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "seo_pages" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "keyword" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "metaDescription" TEXT NOT NULL,
    "h1" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "sources" JSONB NOT NULL DEFAULT '[]',
    "reviewNotes" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "executionId" UUID,
    "publishedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "seo_pages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "seo_pages_applicationId_status_idx" ON "seo_pages"("applicationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "seo_pages_applicationId_slug_key" ON "seo_pages"("applicationId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "seo_pages_applicationId_keyword_key" ON "seo_pages"("applicationId", "keyword");


SELECT apply_tenant_rls();
