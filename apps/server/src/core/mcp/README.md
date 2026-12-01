# Docmost MCP server

An MCP server at `/mcp`, built into the Nest app. Each tool wraps one REST endpoint, so your normal permissions apply. Clients authenticate with OAuth and register themselves, so there is nothing to configure on the server.

## Tools

| Tool | Input |
|---|---|
| `list_spaces` | none |
| `search_pages` | `query`, optional `spaceId`, optional `mode` (defaults to `scatteredPrefix`; see `SEARCH_MODE_HELP`) |
| `read_page` | `pageId`, optional `format` |
| `page_outline` | `pageId`, returns every heading with a deep link |
| `create_page` | `spaceId`, `title`, `content`, optional `format`, optional `parentPageId` |
| `update_page` | `pageId`, optional `content`, optional `format`, `operation` (`replace`, `append`, `prepend`), optional `title` |

`format` is `markdown` (default), `html` or `json`, the same three the pages API accepts. With `json`, `content` is the ProseMirror document as an object. HTML keeps what Markdown can't express, such as highlight, superscript and linked images.

Scopes are `read` and `write`. A read-only grant can search and read but not create or update.

## Setup

**Production.** The server serves the API, `/mcp` and the consent page on `APP_URL`. Use `<APP_URL>/mcp`.

**Local development.** `APP_URL` stays the backend URL (`http://localhost:3000`), because Vite uses it as the target of its proxy. Pointing it at Vite makes Vite forward every API call to itself.

1. `pnpm dev`. The backend is on port 3000 and Vite on 5173.
2. Claude Code runs on your machine and uses `http://localhost:3000/mcp`. Claude.ai and Claude Desktop connect from Anthropic's servers, so they need a tunnel to the backend, for example `cloudflared tunnel --url http://localhost:3000`, with `APP_URL` set to the tunnel URL.
3. In dev the backend has no built frontend, so the login stops at `Cannot GET /oauth/consent`. Either change the port in the address bar to Vite's (5173) and press Enter, or build the frontend once with `pnpm --filter client build` so the backend serves the consent page itself.

## Connect

**Claude.ai and Claude Desktop.** Settings, Connectors, Add custom connector. Enter `<APP_URL>/mcp`, leave the OAuth fields empty, save, Connect. Approve on the Docmost consent page.

**Claude Code.**

```bash
claude mcp add --transport http docmost <APP_URL>/mcp
```

Then `/mcp`, Authenticate, approve in the browser.

## Revoke

```sql
update oauth_grants set revoked_at = now() where id = '<grant id>';
```

All tokens under that grant stop working immediately.

## Adding a tool

One entry in `TOOLS` in `mcp.service.ts`: name, description, zod input, REST path, and a `pick` that trims the response.
