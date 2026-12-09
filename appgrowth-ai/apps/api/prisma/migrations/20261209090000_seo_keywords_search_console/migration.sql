-- AlterEnum
ALTER TYPE "AnalyticsProviderKind" ADD VALUE 'SEARCH_CONSOLE';

-- AlterTable
ALTER TABLE "keyword_research" ADD COLUMN     "cpc" DECIMAL(10,2),
ADD COLUMN     "difficulty" INTEGER,
ADD COLUMN     "importedAt" TIMESTAMPTZ,
ADD COLUMN     "intent" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "rankingUrl" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "searchVolume" INTEGER,
ADD COLUMN     "serpPosition" INTEGER;

-- CreateTable
CREATE TABLE "search_query_daily" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "query" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "country" VARCHAR(3) NOT NULL,
    "clicks" INTEGER NOT NULL,
    "impressions" INTEGER NOT NULL,
    "position" DECIMAL(6,2) NOT NULL,

    CONSTRAINT "search_query_daily_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "search_query_daily_organizationId_applicationId_date_idx" ON "search_query_daily"("organizationId", "applicationId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "search_query_daily_applicationId_date_query_page_country_key" ON "search_query_daily"("applicationId", "date", "query", "page", "country");


-- New tenant table: enable row level security on it.
SELECT apply_tenant_rls();
