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

## Testing

The end-to-end tests in [test/](test/) run the agent against [Floci](https://github.com/floci-io/floci), a local S3 emulator, and a mock ConvertAPI. They never touch the real bucket or the real ConvertAPI service.

The simplest way is `./test.sh` (or `npm run test:docker`). It starts a throwaway Floci container on a random free port, runs the tests, then removes the container. Extra arguments go to `node --test`, for example `./test.sh --test-name-pattern=md5`.

To use a Floci you started yourself:

```sh
docker run -d --rm -p 4566:4566 floci/floci:2.6.0
npm test
```

Set `FLOCI_ENDPOINT` if the emulator is not at `http://localhost:4566`. The agent's own output is shown only when a test fails; set `AGENT_LOGS=1` to always see it.

## Environment variables

Set these in a `.env` file at the project root (it is not committed):

| Variable               | Required | Description                                                 | Sample                   |
| ---------------------- | -------- | ----------------------------------------------------------- | ------------------------ |
| `CONVERT_API_KEY`      | Yes      | ConvertAPI secret used for the conversions                  | `your-convertapi-key`    |
| `AWS_ACCESS_ID`        | Yes      | AWS access key ID with access to the S3 bucket              | `AKIAXXXXXXXXXXXXXXXX`   |
| `AWS_ACCESS_KEY`       | Yes      | AWS secret access key                                       | `xxxxxxxxxxxxxxxxxxxx`   |
| `PORT`                 | No       | HTTP port for the health endpoint (default `8080`)          | `8080`                   |
| `AWS_S3_ENDPOINT`      | No       | S3 endpoint override, for an emulator (default: real AWS)   | `http://localhost:4566`  |
| `CONVERT_API_BASE_URI` | No       | ConvertAPI URL override, for a mock (default: real service) | `http://localhost:9000/` |

```sh
CONVERT_API_KEY=your-convertapi-key
AWS_ACCESS_ID=AKIAXXXXXXXXXXXXXXXX
AWS_ACCESS_KEY=xxxxxxxxxxxxxxxxxxxx
PORT=8080
```
