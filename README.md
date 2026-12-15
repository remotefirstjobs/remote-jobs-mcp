<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/remotefirstjobs/remote-jobs-mcp/main/.github/assets/hero-dark.svg">
  <img alt="Remote Jobs MCP by Remote First Jobs. Search remote jobs in Claude, Cursor or VS Code." src="https://raw.githubusercontent.com/remotefirstjobs/remote-jobs-mcp/main/.github/assets/hero-light.svg" width="100%">
</picture>

# Remote Jobs MCP Server

**Search remote jobs from company career pages in Claude, Cursor or VS Code. Free, no key.**

[![Remote First Jobs][badge-site]](https://remotefirstjobs.com/mcp)
[![npm: @remotefirstjobs/mcp][badge-npm]](https://www.npmjs.com/package/@remotefirstjobs/mcp)
[![MCP server][badge-mcp]](https://modelcontextprotocol.io)
[![node: >=22][badge-node]](https://nodejs.org)
[![license: MIT][badge-license]](https://github.com/remotefirstjobs/remote-jobs-mcp/blob/main/LICENSE)

[Install](#install) · [Tools](#tools) · [What you can ask](#what-you-can-ask) · [Remote Jobs API](https://github.com/remotefirstjobs/remote-jobs-api) · [Remote Jobs RSS](https://github.com/remotefirstjobs/remote-jobs-rss) · [remotefirstjobs.com](https://remotefirstjobs.com)

</div>

## Install

The server runs on your computer with Node.js 22 or later. No account and no API key.

[![Install in Cursor][button-cursor]](https://cursor.com/install-mcp?name=remote-first-jobs&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkByZW1vdGVmaXJzdGpvYnMvbWNwQGxhdGVzdCJdfQ%3D%3D)
[![Install in VS Code][button-vscode]](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522remote-first-jobs%2522%252C%2522type%2522%253A%2522stdio%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522%2540remotefirstjobs%252Fmcp%2540latest%2522%255D%257D)

Claude Code:

```bash
claude mcp add --transport stdio --scope user remote-first-jobs -- npx -y @remotefirstjobs/mcp@latest
```

Claude Desktop, Cursor and other apps take this JSON config:

```json
{
  "mcpServers": {
    "remote-first-jobs": {
      "command": "npx",
      "args": ["-y", "@remotefirstjobs/mcp@latest"]
    }
  }
}
```

- Claude Desktop: Settings → Developer → Edit Config opens `claude_desktop_config.json`.
- Cursor: `~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project.
- VS Code: use **MCP: Add Server**. For the editor configuration in `.vscode/mcp.json`, use `servers` in place of `mcpServers` and add `"type": "stdio"` to the server.
- GitHub Copilot: `~/.copilot/mcp-config.json` with `"type": "stdio"` and `"tools": ["*"]` added to the server.

Restart the app after you change its config. ChatGPT and Claude in a web browser connect only to hosted MCP servers, so use one of the apps above.

## Tools

| Tool | Parameters | What it does |
|---|---|---|
| `search_jobs` | all optional, see below | Finds remote jobs, newest first. |
| `get_job` | `id` or `url` of a job from `search_jobs` | Shows up to 12,000 characters of the job description from your search. |
| `list_categories` | none | Lists the job categories with the `category` value for `search_jobs` and a link to each category page. |

`search_jobs` parameters:

| Parameter | Type | What it does |
|---|---|---|
| `query` | string, 1 to 200 characters | English keywords. Websearch syntax works: `"exact phrase"`, `or`, `-exclude`. |
| `category` | string | One category value from `list_categories`. |
| `seniority` | array of `intern`, `entry_level`, `middle`, `senior`, `staff`, `principal`, `manager`, `director`, `executive` | Keeps only these seniority levels. |
| `countries` | array of up to 30 strings | Country names in English, for example `"United States"` or `"Germany"`. |
| `region` | `europe`, `north_america`, `latin_america`, `asia_pacific` or `middle_east_africa` | Keeps only jobs open to a country in this region. |
| `salary_floor_usd` | integer, 1,000 to 1,000,000 | Require a listed annual minimum at or above this amount in USD. Excludes jobs that list only an upper limit. |
| `min_salary_usd` | integer, 1,000 to 1,000,000 | Include ranges that reach this amount in USD per year. Checks the maximum, or the minimum when the maximum is missing. |
| `posted_within_days` | integer, 1 to 60 | Keeps only jobs published in the last N days. |
| `title_must_include` | boolean | When true, the title must contain all positive words in at least one `OR` alternative. The API handles exclusions and phrase order. |
| `limit` | integer, 1 to 25 | Number of jobs to return, 10 by default. |
| `cursor` | string | `next_cursor` from a previous `search_jobs` result, to get more jobs. |

Every job comes with its Remote First Jobs page link. Apply on that page.

Search covers titles and descriptions by default. To find a specific role, combine a category with a title filter. For example, use the following arguments for senior Go roles in Europe posted in the past week.

```json
{
  "query": "Go OR Golang",
  "category": "software_development",
  "title_must_include": true,
  "region": "europe",
  "seniority": ["senior"],
  "posted_within_days": 7
}
```

Choose one salary filter per search. For a role that starts at $150,000 or more, set `salary_floor_usd` to `150000`. A $130,000–$200,000 range qualifies only if you use `min_salary_usd` instead. Both filters exclude jobs without a listed salary.

## What you can ask

- "Find remote senior Go jobs in Europe posted this week."
- "Show me remote product designer jobs that pay at least $150k."
- "Any DevOps or SRE jobs with a listed salary from the last 3 days?"
- "Tell me more about the first one."

One `search_jobs` call against the live API, through the MCP Inspector:

<img alt="Terminal: the MCP Inspector calls search_jobs with query golang, seniority senior and limit 3, and the server returns three senior jobs, each with its Remote First Jobs link" src="https://raw.githubusercontent.com/remotefirstjobs/remote-jobs-mcp/main/.github/assets/search-jobs-run.png" width="100%">

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/remotefirstjobs/remote-jobs-mcp/main/.github/assets/how-it-works-dark.svg">
  <img alt="You ask, your AI app calls @remotefirstjobs/mcp, the server reads the Remote Jobs API, and the jobs come back with their Remote First Jobs links" src="https://raw.githubusercontent.com/remotefirstjobs/remote-jobs-mcp/main/.github/assets/how-it-works-light.svg" width="100%">
</picture>

## API, RSS or MCP

| | What you get | Use it for |
|---|---|---|
| [Remote Jobs API](https://github.com/remotefirstjobs/remote-jobs-api) | JSON over HTTPS, no key | your own app, site or script |
| [Remote Jobs RSS](https://github.com/remotefirstjobs/remote-jobs-rss) | an RSS feed for every job category and skill | feed readers and automations |
| Remote Jobs MCP Server (this repo) | tools for AI apps | asking Claude, Cursor or VS Code for jobs |

## Data and limits

- The server reads the free [Remote Jobs API](https://remotefirstjobs.com/jobs-api) of Remote First Jobs. Jobs come from thousands of company career pages, never from other job boards.
- Jobs reach the API 24 hours after they go live on the site, and each search covers up to the 500 most recent matching jobs. For the newest jobs, [search on Remote First Jobs](https://remotefirstjobs.com/jobs).
- Only your search words, the category and a page number go to remotefirstjobs.com. Seniority, country, region, salary and date filters run on your computer.
- The server keeps results in memory for up to an hour and saves nothing to disk. It caches each API page for 10 minutes and sends at most 20 requests a minute.

## Data terms

The server is free. If you share jobs you found with it, credit Remote First Jobs as the source and link each job to its page on Remote First Jobs. Do not pass these jobs on to other services as a feed or dataset, for example to LinkedIn Jobs, Indeed or Jooble, and do not resell them. The full terms are on the [Remote Jobs API page](https://remotefirstjobs.com/jobs-api).

## Troubleshooting

- Restart your app after you change its MCP config.
- "needs Node.js 22 or later": install a newer Node.js from [nodejs.org](https://nodejs.org) and restart the app.
- On Windows, if Claude Desktop cannot start `npx`, use `"command": "cmd"` and `"args": ["/c", "npx", "-y", "@remotefirstjobs/mcp@latest"]`.
- "Too many searches in a minute": wait the number of seconds in the message, then ask again.
- Logs go to stderr. In Claude Desktop on macOS they are in `~/Library/Logs/Claude/mcp-server-remote-first-jobs.log`.

## Support

Report a bug or ask a question through the [contact page](https://remotefirstjobs.com/contact-us).

## Development

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npx @modelcontextprotocol/inspector --cli node dist/index.js --method tools/list
```

The source is at https://github.com/remotefirstjobs/remote-jobs-mcp.

Tests use synthetic data and a local HTTP server. `RFJ_API_BASE` points the server at another API host for testing.

## Releasing (maintainers)

Publish the first release manually from the reviewed source. For later versions, use staged publishing.

1. Bump `version` in `package.json` and both versions in `server.json`, and merge it to `main`.
2. Within 2 days before the first such release, the npm owner links the package to this repo's workflow:

   ```bash
   npm trust github @remotefirstjobs/mcp --file publish.yml --repo remotefirstjobs/remote-jobs-mcp --env release --allow-stage-publish
   ```

3. Create the GitHub Release `v<version>` from `main`. The `publish.yml` workflow stages the version on npm, with provenance.
4. The npm owner approves the staged version with 2FA, with `npm stage approve` or in the Staged Packages tab on npmjs.com.

Publish the matching `server.json` to the [MCP Registry](https://registry.modelcontextprotocol.io) after the package is available on npm. Verify the published version and its installation command.

## License

MIT, see [LICENSE](https://github.com/remotefirstjobs/remote-jobs-mcp/blob/main/LICENSE).

Remote First Jobs was previously called JobsCollider. More remote jobs on [remotefirstjobs.com](https://remotefirstjobs.com).

[badge-site]: https://img.shields.io/badge/remotefirstjobs.com-E9003E?style=flat-square&labelColor=0F1215&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMDAgMzAwIj48cmVjdCB3aWR0aD0iMzAwIiBoZWlnaHQ9IjMwMCIgcng9IjQ4IiBmaWxsPSIjRTkwMDNFIi8%2BPHBhdGggZD0iTTEwMy4yMTEgMjEyLjIxOEwxMDIuODk0IDE3OS4xNTNDMTAyLjg5NCAxNTYuMDYgMTAzLjUyOSAxMzguNjUzIDEwNC44MDEgMTI2LjkzMkMxMDYuMDcyIDExNS4yMTEgMTA2LjcwOCAxMDkgMTA2LjcwOCAxMDguM0MxMDkuMDM4IDEwMi4xNzcgMTEzLjQ4OCA5OS4xMTU2IDEyMC4wNTcgOTkuMTE1NkMxMjEuNTQgOTkuMTE1NiAxMjIuMjgyIDk5LjgxNTMgMTIyLjI4MiAxMDEuMjE1QzEyMi4yODIgMTAxLjM5IDEyMi4wNyAxMDIuNzg5IDEyMS42NDYgMTA1LjQxNEMxMTcuODMyIDEyOS45MDYgMTE1LjkyNSAxNjIuMjcxIDExNS45MjUgMjAyLjUwOUMxMTUuOTI1IDIwNy40MDcgMTE2Ljc3MyAyMTguNjA0IDExOC40NjggMjM2LjA5OEMxMjAuMTYzIDI1My41OTMgMTIwLjkwNCAyNjMuNzQgMTIwLjY5MyAyNjYuNTM5QzEyMC40ODEgMjY5LjUxMyAxMTguNzg2IDI3MSAxMTUuNjA3IDI3MUMxMDguODI3IDI3MC40NzUgMTAxLjMwNCAyNjYuMTAyIDkzLjA0MDQgMjU3Ljg3OUM4NC45ODg1IDI0OS42NTYgNzcuNDY2MiAyMzkuMjQ3IDcwLjQ3MzggMjI2LjY1MUM2My40ODEzIDIxNC4wNTUgNTcuNjU0MSAxOTkuMzYgNTIuOTkyNSAxODIuNTY1QzQ4LjMzMDggMTY1Ljc3IDQ2IDE0OS4zMjUgNDYgMTMzLjIzQzQ2IDExNy4xMzUgNTAuMDI2IDEwMC4zNCA1OC4wNzggODIuODQ1NkM2Mi43Mzk2IDczLjA0ODYgNjguMjQ4OSA2NC4xMjYzIDc0LjYwNTcgNTYuMDc4OEM4MS4xNzQ0IDQ4LjAzMTQgODkuNzU2MSA0MS4zODM0IDEwMC4zNTEgMzYuMTM1QzExMC45NDYgMzAuNzExNyAxMjIuNiAyOCAxMzUuMzEzIDI4QzE1OC44MzQgMjggMTc3LjkwNCAzNi40ODQ4IDE5Mi41MjUgNTMuNDU0N0MyMDcuMzU3IDcwLjI0OTUgMjE0Ljc3NCA4OS40MDYxIDIxNC43NzQgMTEwLjkyNEMyMTQuNzc0IDEzNi4xMTcgMjA0LjkyMSAxNTUuMDk5IDE4NS4yMTQgMTY3Ljg2OUMxNzQuNjE5IDE3NC44NjcgMTYxLjggMTc5LjA2NiAxNDYuNzU2IDE4MC40NjVDMTQ1LjI3MiAxODAuODE2IDE0NC41MzEgMTgxLjUxNSAxNDQuNTMxIDE4Mi41NjVDMTQ0LjUzMSAxODYuMDY0IDE0OC40NSAxOTIuNDQ5IDE1Ni4yOTEgMjAxLjcyMUMxNjQuMzQyIDIxMC44MTggMTc1LjA0NCAyMTkuOTE2IDE4OC4zOTMgMjI5LjAxM0MyMDEuOTU0IDIzNy45MzUgMjE0Ljc3NCAyNDIuODMzIDIyNi44NTIgMjQzLjcwOEMyMzQuNjkxIDI0My43MDggMjM4LjgwNyAyNDIuOTAyIDI0NC41IDIzOEMyNDYuNjE5IDIzNS45MDEgMjQ5LjQ1IDIzNS43MjUgMjUwIDIzNkMyNTIgMjM3IDI1NC41IDIzOS44NDMgMjU0LjUgMjQyQzI1NC41IDI0MyAyNTUuMzUxIDI0NC43NTggMjUwLjA1NCAyNDkuNDgyQzI0NC43NTYgMjU0LjAzIDIzOS42NzEgMjU3Ljc5MSAyMzQuNzk4IDI2MC43NjZDMjIzLjU2NyAyNjcuNTg5IDIxMC44NTMgMjcxIDE5Ni42NTcgMjcxQzE4Mi42NzIgMjcxIDE3MC41OTQgMjY3LjUwMSAxNjAuNDIzIDI2MC41MDNDMTUwLjQ2NCAyNTMuNTA2IDE0Mi44MzUgMjQ0LjMyMSAxMzcuNTM4IDIzMi45NDlDMTI3LjE1NSAyMTAuNzMxIDEyMS45NjQgMTg3LjI4OCAxMjEuOTY0IDE2Mi42MjFDMTIxLjk2NCAxNTkuOTk3IDEyMy4xMjkgMTU4LjY4NSAxMjUuNDYgMTU4LjY4NUMxMjYuMzA4IDE1OC44NTkgMTI3Ljc5MSAxNTkuNjQ3IDEyOS45MSAxNjEuMDQ2QzEzNi4wNTQgMTY1LjA3IDE0My4yNTkgMTY3LjQzMiAxNTEuNTIzIDE2OC4xMzJDMTYxLjA1OSAxNjguMTMyIDE2OC4yNjMgMTY0LjgwOCAxNzMuMTM2IDE1OC4xNkMxNzguMjIyIDE1MS4zMzcgMTgwLjc2NSAxNDIuNDE1IDE4MC43NjUgMTMxLjM5M0MxODAuNzY1IDEyMC4xOTcgMTc4LjMyNyAxMDguODI1IDE3My40NTQgOTcuMjc4NkMxNjguNTggODUuNTU3MyAxNjAuNjM0IDc1LjMyMjkgMTQ5LjYxNiA2Ni41NzU2QzEzOC41OTcgNTcuODI4MyAxMjUuODg0IDUzLjQ1NDcgMTExLjQ3NSA1My40NTQ3QzEwMC4yNDUgNTMuNDU0NyA4OC45MDg1IDYwLjM2NSA3Ny40NjYzIDc0LjE4NThDNjYuMjM1OCA4OC4wMDY1IDYwLjYyMDcgMTA0LjUzOSA2MC42MjA3IDEyMy43ODNDNjAuNjIwNyAxMzguNDc4IDY0LjExNjkgMTU0LjgzNiA3MS4xMDk0IDE3Mi44NTVDNzguMTAxOSAxOTAuNyA4OC4yNzI4IDIwNi43MDcgMTAxLjYyMiAyMjAuODc4SDEwMS45NEMxMDIuNTc2IDIyMC44NzggMTAyLjg5NCAyMjAuMTc4IDEwMi44OTQgMjE4Ljc3OUwxMDMuMjExIDIxMi4yMThaIiBmaWxsPSIjZmZmIi8%2BPC9zdmc%2B
[badge-npm]: https://img.shields.io/badge/npm-%40remotefirstjobs%2Fmcp-7F21FE?style=flat-square&labelColor=0F1215&logo=npm&logoColor=white
[badge-mcp]: https://img.shields.io/badge/MCP-server-7F21FE?style=flat-square&labelColor=0F1215&logo=modelcontextprotocol&logoColor=white
[badge-node]: https://img.shields.io/badge/node-%E2%89%A522-7F21FE?style=flat-square&labelColor=0F1215&logo=nodedotjs&logoColor=white
[badge-license]: https://img.shields.io/badge/license-MIT-7F21FE?style=flat-square&labelColor=0F1215
[button-cursor]: https://img.shields.io/badge/Install_in-Cursor-7F21FE?style=for-the-badge&labelColor=0F1215&logo=cursor&logoColor=white
[button-vscode]: https://img.shields.io/badge/Install_in-VS_Code-7F21FE?style=for-the-badge&labelColor=0F1215&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0iIzNEQTZGNSIgZD0iTTIzLjE1IDIuNTg3TDE4LjIxLjIxYTEuNDk0IDEuNDk0IDAgMCAwLTEuNzA1LjI5bC05LjQ2IDguNjMtNC4xMi0zLjEyOGEuOTk5Ljk5OSAwIDAgMC0xLjI3Ni4wNTdMLjMyNyA3LjI2MUExIDEgMCAwIDAgLjMyNiA4Ljc0TDMuODk5IDEyIC4zMjYgMTUuMjZhMSAxIDAgMCAwIC4wMDEgMS40NzlMMS42NSAxNy45NGEuOTk5Ljk5OSAwIDAgMCAxLjI3Ni4wNTdsNC4xMi0zLjEyOCA5LjQ2IDguNjNhMS40OTIgMS40OTIgMCAwIDAgMS43MDQuMjlsNC45NDItMi4zNzdBMS41IDEuNSAwIDAgMCAyNCAyMC4wNlYzLjkzOWExLjUgMS41IDAgMCAwLS44NS0xLjM1MnptLTUuMTQ2IDE0Ljg2MUwxMC44MjYgMTJsNy4xNzgtNS40NDh2MTAuODk2eiIvPjwvc3ZnPg%3D%3D
