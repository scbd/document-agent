# Document Agent

Converts office documents (Word, etc.) to PDF.

The agent watches the S3 bucket `cbd.document-agent`. It takes each file placed under `source/`, converts it to PDF with [ConvertAPI](https://www.convertapi.com/), and writes the result to `target/<name>.pdf`. The ConvertAPI response is saved next to it as `target/<name>.pdf.txt`. The source file is deleted afterwards, even if the conversion failed.

## Installation

```sh
npm install
```

## Running

```sh
npm start
```

A health endpoint on `GET /` returns `OK <timestamp>`, or the last error as JSON.

## Environment variables

Set these in a `.env` file at the project root (it is not committed). `npm start` loads it with Node's built-in `--env-file-if-exists`; plain `node main.js` does not.

| Variable               | Required | Description                                                         | Sample                   |
| ---------------------- | -------- | ------------------------------------------------------------------- | ------------------------ |
| `CONVERT_API_KEY`      | Yes      | ConvertAPI secret used for the conversions                          | `your-convertapi-key`    |
| `S3_BUCKET`            | No       | S3 bucket used as the work queue (default `cbd.document-agent`)     | `cbd.document-agent`     |
| `PORT`                 | No       | HTTP port for the health endpoint (default `8080`)                  | `8080`                   |
| `CONVERT_API_BASE_URI` | No       | ConvertAPI URL override, for a mock (default: real service)         | `http://localhost:9000/` |

```sh
CONVERT_API_KEY=your-convertapi-key
AWS_PROFILE=document-agent
```

### AWS

The agent uses the AWS SDK for JavaScript v3, which reads its region, credentials and endpoint from the standard AWS settings. The agent stops at startup if no region is set.

- **Locally, use `AWS_PROFILE`** with a profile from `~/.aws/config`. The profile supplies both credentials and region, and no secret goes into `.env`.
- **In containers and servers**, use an IAM role where available. Otherwise set `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_REGION`.
- **For an S3 emulator** (tests only), set `AWS_ENDPOINT_URL_S3`. The agent then switches to path-style URLs, which emulators need.

The bucket `cbd.document-agent` is in `us-east-1`.

References:

- [Setting credentials in Node.js](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html)
- [Environment variables supported by the AWS SDKs](https://docs.aws.amazon.com/sdkref/latest/guide/environment-variables.html)
- [Service-specific endpoints (`AWS_ENDPOINT_URL_S3`)](https://docs.aws.amazon.com/sdkref/latest/guide/feature-ss-endpoints.html)

## Testing

The end-to-end tests in [test/](test/) run the agent against [Floci](https://github.com/floci-io/floci), a local S3 emulator, and a mock ConvertAPI. They never touch the real bucket or the real ConvertAPI service.

The simplest way is `./test.sh` (or `npm run test:docker`). It starts a throwaway Floci container on a random free port, runs the tests, then removes the container. Extra arguments go to `node --test`, for example `./test.sh --test-name-pattern=md5`.

To use a Floci you started yourself:

```sh
docker run -d --rm -p 4566:4566 floci/floci:2.6.0
npm test
```

Set `FLOCI_ENDPOINT` if the emulator is not at `http://localhost:4566`. The agent's own output is shown only when a test fails; set `AGENT_LOGS=1` to always see it.

## Docker

The [build workflow](.github/workflows/build.yml) builds and smoke-tests a Linux image on every push. It publishes to `ghcr.io/scbd/document-agent` only for:

| Trigger                            | Image tags               |
| ---------------------------------- | ------------------------ |
| CalVer tag push (e.g. `2026.49.0`) | `2026.49.0` and `latest` |
| Push to the `dev` branch           | `dev`                    |

Other branches are built and tested, but not pushed.

```sh
docker build -t document-agent .
docker run --env-file .env -p 8080:8080 document-agent
```

The container has no `~/.aws`. To use `AWS_PROFILE` from `.env`, mount your AWS config read-only:

```sh
docker run --env-file .env -v ~/.aws:/home/node/.aws:ro -p 8080:8080 document-agent
```

In production, pass `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_REGION`, or use an IAM role.
