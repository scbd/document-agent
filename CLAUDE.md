# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

`document-posting-agent` is a small Node.js worker that converts office documents (Word, etc.) to PDF. It is a single file, [main.js](main.js), with no build step. End-to-end tests are in [test/](test/).

## Commands

```sh
npm install                  # install dependencies
npm start                    # run the agent (polls S3 and serves the health endpoint)
npm test                     # end-to-end tests; needs Floci: docker run -d --rm -p 4566:4566 floci/floci:2.6.0
npx eslint main.js           # lint (config in .eslintrc.json)
```

Environment variables (loaded from `.env` via `dotenv`):

| Variable               | Purpose                                                               |
| ---------------------- | --------------------------------------------------------------------- |
| `CONVERT_API_KEY`      | ConvertAPI secret used for the conversion                             |
| `S3_BUCKET`            | Optional work-queue bucket (default `cbd.document-agent`)             |
| `PORT`                 | Optional HTTP port for the health endpoint (default `8080`)           |
| `S3_FORCE_PATH_STYLE`  | Optional; `true` for S3 emulators, which cannot serve virtual hosts   |
| `CONVERT_API_BASE_URI` | Optional ConvertAPI URL; the tests point it at a mock                 |

AWS region, credentials and endpoint come from the SDK's standard settings (`AWS_PROFILE` recommended, or `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_ENDPOINT_URL_S3`). The agent exits at startup if no region resolves.

## Architecture

The agent uses an S3 bucket (`S3_BUCKET`, default `cbd.document-agent` in us-east-1) as a work queue:

1. `mainLoop()` calls `poll()`, then reschedules itself with `setTimeout`: 5s if a document was processed, 60s if the queue was empty, 15s after an error.
2. `poll()` lists up to 2 keys under `source/` and processes `Contents[1]` (index 0 is assumed to be the `source/` folder placeholder object itself). One document is handled per loop.
3. `processKey()` downloads the source to a temp file, converts it to PDF through the hosted **ConvertAPI** service, then uploads:
   - `target/<name>.pdf`, with the source ETag stored as `md5` metadata
   - `target/<name>.pdf.txt`, the JSON ConvertAPI response
4. The source key is **always deleted** in `finally`, even when conversion fails, so a failed document is not retried.
5. An Express server on `/` returns `OK <timestamp>`, or the last loop error as JSON. This is used for HTTP monitoring.

Some other system (not in this repo) drops files into `source/` and reads results from `target/`.

The S3 client is `@aws-sdk/client-s3` (AWS SDK v3), called with `S3.send(new <Command>(...))`.

### Legacy `word-to-pdf/`

[word-to-pdf/](word-to-pdf/) is a C# console app (`WordToPdf.exe`) that converted `.doc`/`.docx` to PDF through Word automation on Windows. Commit `ee2c7e4` replaced it with ConvertAPI, and `main.js` no longer calls it. Do not change it unless you are asked to.

## Coding standards

SCBD's team standards are in [software-development-standards.md](https://github.com/scbd/documentation/blob/master/devops/software-development-standards.md) (version 0.3, updated 2026-06-08). Fetch it with:

```sh
gh api repos/scbd/documentation/contents/devops/software-development-standards.md -H "Accept: application/vnd.github.raw"
```

The points that matter most for this repo:

- **Naming:** camelCase for variables and functions, PascalCase for classes, UPPER_SNAKE_CASE for constants and environment variables, kebab-case for file and directory names.
- **Function prefixes:** `get` returns a record or throws, `find` returns a record or `null`, `lookup` maps a code to an ID, and `search`/`list` return arrays. Prefer early returns (short-circuit conditionals) to nested `if` blocks.
- **Lint and format:** the standard is semistandard (JS) with a 120-character line limit. This repo still uses the older `eslint-config-standard` with most whitespace rules turned off, so do not reformat existing code unless you are asked to.
- **Git:** GitHub Flow on `master` with squash merges. Branches are named `<type>/<ticket-id>-<short-description>` (for example `feature/JIRA-123-...`, `bugfix/`, `hotfix/`, `chore/`). Commit subjects are imperative, lowercase, have no trailing period and are at most 72 characters, with an optional `(<scope>)` prefix.
- **Releases:** tags use `<year>.<weekOfYear>.<patch>`, for example `2026.49.0`.
- **Comments and docs:** use JSDoc for functions and keep comments to the "why". The README must cover how to run, debug and configure the project, including environment variables.

**Review reminder:** check this summary against the upstream standards by **2027-12-07**. The upstream document is reviewed quarterly, and its own next review date (2026-09-01) has already passed. Update this section and the review date when you do.
