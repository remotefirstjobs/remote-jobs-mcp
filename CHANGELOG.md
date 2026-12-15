# Changelog

All notable changes to `@remotefirstjobs/mcp` go here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

## [1.1.0] - 2026-12-15

### Added

- Use `salary_floor_usd` for jobs with a listed minimum annual salary. The existing `min_salary_usd` filter still accepts ranges that reach the target.

### Changed

- With `title_must_include`, a title can match either side of an unquoted `OR`. Earlier versions required the words on both sides.
- Title searches distinguish C, C++ and C# and skip incidental Go matches in go-to-market titles.
- Salary amounts close to a threshold retain their exact dollar values.

## [1.0.0] - 2026-12-14

### Added

- `search_jobs`, `get_job` and `list_categories` tools over stdio, reading the free Remote Jobs API of Remote First Jobs.
- Installation instructions for Claude, Cursor and VS Code.
- In-memory caching and a request limit per minute.

[1.0.0]: https://github.com/remotefirstjobs/remote-jobs-mcp/tree/v1.0.0
