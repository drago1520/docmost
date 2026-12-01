import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { Workspace } from '@docmost/db/types/entity.types';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { htmlEscape } from '../../common/helpers/html-escaper';
import { jsonToHtml } from '../../collaboration/collaboration.util';
import { ShareService } from './share.service';

/*
 * Plain-HTML copy of a shared page for crawlers that don't run JavaScript (Zipchat).
 * Same access rules as /share: only shared pages, restricted pages stay hidden.
 */
@Controller('share-html')
export class ShareHtmlController {
  constructor(private readonly shareService: ShareService) {}

  @Get('p/:pageSlug')
  async getPage(
    @Param('pageSlug') pageSlug: string,
    @AuthWorkspace() workspace: Workspace,
    @Res() res: FastifyReply,
  ) {
    const pageId = pageSlug.split('-').pop();
    const { page, share } = await this.shareService.getSharedPage(
      { pageId },
      workspace.id,
    );
    if (!(await this.shareService.isSharingAllowed(workspace.id, share.spaceId))) {
      throw new NotFoundException('Shared page not found');
    }

    const { pageTree } = await this.shareService.getShareTree(share.id, workspace.id);
    const links = pageTree
      .filter((p) => p.parentPageId === page.id)
      .map((p) => `<li><a href="/api/share-html/p/${p.slugId}">${htmlEscape(p.title ?? 'untitled')}</a></li>`)
      .join('');

    const title = htmlEscape(page.title ?? 'untitled');
    res.type('text/html').send(
      `<!doctype html><html><head><meta charset="utf-8">${!share.searchIndexing ? '<meta name="robots" content="noindex" />' : ''}<title>${title}</title></head>` +
        `<body><h1>${title}</h1>${jsonToHtml(page.content)}${links ? `<ul>${links}</ul>` : ''}</body></html>`,
    );
  }
}
