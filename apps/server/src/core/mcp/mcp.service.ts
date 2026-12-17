import { Injectable } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { FastifyInstance } from 'fastify';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { SEARCH_MODES, SEARCH_MODE_HELP } from '../search/search-strategies';
import { EnvironmentService } from '../../integrations/environment/environment.service';

const slug = (title: string) =>
  (title || 'untitled').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);

// Headings can sit inside callouts, details etc, so walk the whole tree.
const headings = (node: any, out: any[] = []) => {
  if (node?.type === 'heading') {
    out.push({
      level: node.attrs?.level,
      id: node.attrs?.id,
      text: (node.content ?? []).map((t: any) => t.text ?? '').join(''),
    });
  }
  for (const child of node?.content ?? []) headings(child, out);
  return out;
};

const format = z.enum(['markdown', 'html', 'json']).default('markdown');
const content = z.union([z.string(), z.record(z.string(), z.any())]);

// Every tool is a thin wrapper over one REST endpoint. The call goes through
// Fastify in-process, so the endpoint's guard, validation, OAuth scope and
// audit logging apply exactly as they do for the web client.
const TOOLS = [
  {
    name: 'list_spaces',
    description: 'List the spaces the user belongs to. Needed for create_page.',
    input: z.object({}),
    path: '/api/spaces',
    body: () => ({ limit: 100 }),
    pick: (d: any, _base?: string) =>
      d.items.map((s: any) => ({ id: s.id, name: s.name, slug: s.slug })),
  },
  {
    name: 'search_pages',
    description:
      'Full-text search over pages. Returns page ids for read_page and update_page.',
    input: z.object({
      query: z.string(),
      spaceId: z.string().optional(),
      mode: z
        .enum(SEARCH_MODES)
        .default('scatteredPrefix')
        .describe(
          Object.entries(SEARCH_MODE_HELP)
            .map(([m, h]) => `${m}: ${h}`)
            .join('; '),
        ),
    }),
    path: '/api/search',
    body: (a: any) => ({ ...a, limit: 10 }),
    pick: (d: any, _base?: string) =>
      d.items.map((p: any) => ({
        id: p.id,
        slugId: p.slugId,
        title: p.title,
        rank: p.rank,
        space: p.space?.name,
        updatedAt: p.updatedAt,
        snippet: p.highlight?.replace(/<\/?b>/g, ''),
      })),
  },
  {
    name: 'read_page',
    description: 'Read a page as markdown (default), html or json.',
    input: z.object({ pageId: z.string(), format }),
    path: '/api/pages/info',
    body: (a: any) => a,
    pick: (d: any, _base?: string) => ({
      id: d.id,
      slugId: d.slugId,
      title: d.title,
      spaceId: d.spaceId,
      parentPageId: d.parentPageId,
      updatedAt: d.updatedAt,
      content: d.content,
    }),
  },
  {
    name: 'page_outline',
    description:
      'List the headings of a page with a deep link to each, for jumping to a section.',
    input: z.object({ pageId: z.string() }),
    path: '/api/pages/info',
    body: (a: any) => a,
    pick: (d: any, base: string) => {
      const pageUrl = `${base}/s/${d.space?.slug}/p/${slug(d.title)}-${d.slugId}`;
      return {
        id: d.id,
        title: d.title,
        url: pageUrl,
        headings: headings(d.content).map((h) => ({ ...h, url: `${pageUrl}#${h.id}` })),
      };
    },
  },
  {
    name: 'create_page',
    description:
      'Create a page from markdown (default), html or json. Use list_spaces to get a spaceId.',
    input: z.object({
      spaceId: z.string(),
      title: z.string(),
      content,
      format,
      parentPageId: z.string().optional(),
    }),
    path: '/api/pages/create',
    body: (a: any) => a,
    pick: (d: any, _base?: string) => ({ id: d.id, slugId: d.slugId, title: d.title }),
  },
  {
    name: 'update_page',
    description:
      'Replace, append or prepend content (markdown by default, html or json) on a page, and/or rename it.',
    input: z.object({
      pageId: z.string(),
      content: content.optional(),
      format,
      operation: z.enum(['replace', 'append', 'prepend']).default('replace'),
      title: z.string().optional(),
    }),
    path: '/api/pages/update',
    body: (a: any) => a,
    pick: (d: any, _base?: string) => ({ id: d.id, slugId: d.slugId, title: d.title }),
  },
  {
    name: 'delete_page',
    description:
      'Move a page and its child pages to the space trash (restorable). permanentlyDelete=true erases it for good and needs space admin.',
    input: z.object({
      pageId: z.string(),
      permanentlyDelete: z.boolean().default(false),
    }),
    path: '/api/pages/delete',
    body: (a: any) => a,
    pick: (_d: any, _base?: string) => 'Deleted.',
  },
  {
    name: 'move_page',
    description:
      'Move a page under another parent in the same space, or to the root when parentPageId is omitted. Without position it goes last among its new siblings.',
    input: z.object({
      pageId: z.string(),
      parentPageId: z.string().optional(),
      position: z.string().optional().describe('Fractional-index sort key from a sibling page; omit to put the page last.'),
    }),
    path: '/api/pages/move',
    body: (a: any) => a,
    pick: (_d: any, _base?: string) => 'Moved.',
  },
  {
    name: 'move_page_to_space',
    description:
      'Move a page and its child pages to the root of another space. Use list_spaces for the spaceId.',
    input: z.object({ pageId: z.string(), spaceId: z.string() }),
    path: '/api/pages/move-to-space',
    body: (a: any) => a,
    pick: (_d: any, _base?: string) => 'Moved.',
  },
];

@Injectable()
export class McpService {
  constructor(
    private adapterHost: HttpAdapterHost,
    private env: EnvironmentService,
  ) {}

  createServer(headers: Record<string, string | undefined>): McpServer {
    const server = new McpServer({ name: 'docmost', version: '1.0.0' });
    const fastify = this.adapterHost.httpAdapter.getInstance<FastifyInstance>();
    const base = this.env.getAppUrl().replace(/\/$/, '');

    for (const tool of TOOLS) {
      server.registerTool(
        tool.name,
        { description: tool.description, inputSchema: tool.input },
        async (args: any) => {
          const res = await fastify.inject({
            method: 'POST',
            url: tool.path,
            headers: { ...headers, 'content-type': 'application/json' },
            payload: tool.body(args),
          });
          const json = res.json();
          if (res.statusCode >= 400) {
            throw new Error(
              `${tool.path} failed with ${res.statusCode}: ${json.message ?? res.body}`,
            );
          }
          const out = tool.pick(json.data, base);
          return {
            content: [
              {
                type: 'text' as const,
                text: typeof out === 'string' ? out : JSON.stringify(out, null, 2),
              },
            ],
          };
        },
      );
    }
    return server;
  }
}
