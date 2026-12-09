import { Body, Controller, Delete, Get, Header, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AuthUser, CurrentOrg, CurrentUser, OrgContext, Public, RequirePermission } from '../../common/decorators';
import { PageStatus, SeoPagesService } from './seo-pages.service';
import { SeoService } from './seo.service';

class KeywordImportDto {
  @ApiProperty({ description: 'Semrush CSV export, a table copied from Semrush, or one keyword per line' }) @IsString() @MinLength(1) @MaxLength(1_000_000) text: string;
  @ApiPropertyOptional({ description: 'Semrush database country (two letters). Defaults to the organization country.', example: 'IN' }) @IsOptional() @Matches(/^[A-Za-z]{2}$/) country?: string;
  @ApiPropertyOptional({ enum: ['semrush', 'other'], default: 'semrush' }) @IsOptional() @IsIn(['semrush', 'other']) source?: string;
}
class SettingsDto {
  @ApiPropertyOptional({ example: 'https://beyondlife.family' }) @IsOptional() @IsString() @MaxLength(200) websiteUrl?: string;
  @ApiPropertyOptional({ example: '/guides' }) @IsOptional() @IsString() @MaxLength(40) pathPrefix?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() autoWrite?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() autoPublish?: boolean;
  @ApiPropertyOptional({ minimum: 0, maximum: 7 }) @IsOptional() @IsInt() @Min(0) @Max(7) pagesPerWeek?: number;
}
class WriteDto { @ApiProperty() @IsString() @MinLength(2) @MaxLength(100) keyword: string }
class StatusDto { @ApiProperty({ enum: ['DRAFT', 'PUBLISHED', 'NEEDS_REVIEW', 'ARCHIVED'] }) @IsIn(['DRAFT', 'PUBLISHED', 'NEEDS_REVIEW', 'ARCHIVED']) status: PageStatus }
class SummaryQuery {
  @ApiPropertyOptional({ default: 28 }) @IsOptional() @Type(() => Number) @IsInt() @Min(7) @Max(90) days?: number;
}

@ApiTags('SEO') @ApiBearerAuth() @ApiHeader({ name: 'X-Organization-Id', required: true })
@Controller('apps/:appId/seo')
export class SeoController {
  constructor(private seo: SeoService, private pages: SeoPagesService) {}

  @RequirePermission('analytics.read') @Get() @ApiOperation({ summary: 'Search Console performance, striking-distance queries and keyword gaps for an app' })
  summary(@CurrentOrg() o: OrgContext, @CurrentUser() u: AuthUser, @Param('appId', ParseUUIDPipe) appId: string, @Query() q: SummaryQuery) { return this.seo.summary(o.id, u.id, appId, q.days ?? 28); }

  @RequirePermission('apps.write') @Post('keywords/import') @HttpCode(200) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Import keyword data from a Semrush export or pasted table (free plan friendly: no API key needed)' })
  importKeywords(@CurrentOrg() o: OrgContext, @CurrentUser() u: AuthUser, @Param('appId', ParseUUIDPipe) appId: string, @Body() dto: KeywordImportDto) { return this.seo.importKeywords(o.id, u.id, appId, dto); }

  @RequirePermission('apps.write') @Delete('keywords/:id') @HttpCode(204)
  deleteKeyword(@CurrentOrg() o: OrgContext, @CurrentUser() u: AuthUser, @Param('appId', ParseUUIDPipe) appId: string, @Param('id', ParseUUIDPipe) id: string) { return this.seo.deleteKeyword(o.id, u.id, appId, id); }

  // ── Website + automatic pages ──
  @RequirePermission('apps.read') @Get('settings')
  settings(@CurrentOrg() o: OrgContext, @CurrentUser() u: AuthUser, @Param('appId', ParseUUIDPipe) appId: string) { return this.pages.settings(o.id, u.id, appId); }

  @RequirePermission('apps.write') @Patch('settings') @ApiOperation({ summary: 'App website, page path, weekly automatic writing and auto-publish' })
  updateSettings(@CurrentOrg() o: OrgContext, @CurrentUser() u: AuthUser, @Param('appId', ParseUUIDPipe) appId: string, @Body() dto: SettingsDto) { return this.pages.updateSettings(o.id, u.id, appId, dto); }

  @RequirePermission('apps.read') @Get('site-check') @Throttle({ default: { limit: 10, ttl: 60_000 } }) @ApiOperation({ summary: 'Checks that <website><path>/ is forwarded to AppGrowth' })
  siteCheck(@CurrentOrg() o: OrgContext, @CurrentUser() u: AuthUser, @Param('appId', ParseUUIDPipe) appId: string) { return this.pages.checkSite(o.id, u.id, appId); }

  @RequirePermission('apps.read') @Get('pages')
  listPages(@CurrentOrg() o: OrgContext, @CurrentUser() u: AuthUser, @Param('appId', ParseUUIDPipe) appId: string) { return this.pages.list(o.id, u.id, appId); }

  @RequirePermission('ai.run') @Post('pages') @HttpCode(202) @Throttle({ default: { limit: 10, ttl: 60_000 } }) @ApiOperation({ summary: 'Write (or rewrite) the page for one keyword with the SEO page writer agent' })
  writePage(@CurrentOrg() o: OrgContext, @CurrentUser() u: AuthUser, @Param('appId', ParseUUIDPipe) appId: string, @Body() dto: WriteDto) { return this.pages.write(o.id, appId, dto.keyword, { trigger: 'manual', requestedById: u.id }); }

  @RequirePermission('apps.read') @Get('pages/:id/preview')
  preview(@CurrentOrg() o: OrgContext, @CurrentUser() u: AuthUser, @Param('appId', ParseUUIDPipe) appId: string, @Param('id', ParseUUIDPipe) id: string) { return this.pages.preview(o.id, u.id, appId, id); }

  @RequirePermission('apps.write') @Patch('pages/:id') @ApiOperation({ summary: 'Publish, unpublish (DRAFT) or archive a page' })
  setStatus(@CurrentOrg() o: OrgContext, @CurrentUser() u: AuthUser, @Param('appId', ParseUUIDPipe) appId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto) { return this.pages.setStatus(o.id, u.id, appId, id, dto.status); }

  @RequirePermission('apps.write') @Delete('pages/:id') @HttpCode(204)
  deletePage(@CurrentOrg() o: OrgContext, @CurrentUser() u: AuthUser, @Param('appId', ParseUUIDPipe) appId: string, @Param('id', ParseUUIDPipe) id: string) { return this.pages.remove(o.id, u.id, appId, id); }
}

/**
 * Public pages, served to the app's website: <website><prefix>/* is forwarded to /api/v1/sites/<appId>/*.
 * Canonical URLs always point at the app's website, so search engines credit that domain.
 */
@ApiTags('SEO') @Controller('sites/:appId')
export class SitesController {
  constructor(private pages: SeoPagesService) {}

  private send(res: Response, body: string | null, type: string) {
    if (body == null) throw new NotFoundException();
    res.type(type).set('Cache-Control', 'public, max-age=600').set('X-Robots-Tag', 'index, follow').send(body);
  }

  @Public() @SkipThrottle() @Throttle({ default: { limit: 300, ttl: 60_000 } }) @Get()
  async index(@Param('appId') appId: string, @Res() res: Response) { this.send(res, await this.pages.publicIndex(appId), 'html'); }

  @Public() @SkipThrottle() @Throttle({ default: { limit: 300, ttl: 60_000 } }) @Get('sitemap.xml') @Header('Content-Type', 'application/xml')
  async sitemap(@Param('appId') appId: string, @Res() res: Response) { this.send(res, await this.pages.publicSitemap(appId), 'application/xml'); }

  @Public() @SkipThrottle() @Throttle({ default: { limit: 300, ttl: 60_000 } }) @Get(':slug')
  async page(@Param('appId') appId: string, @Param('slug') slug: string, @Res() res: Response) { this.send(res, await this.pages.publicPage(appId, slug), 'html'); }
}
