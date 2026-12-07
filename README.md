# Document Agent

Converts office documents (Word, etc.) to PDF.

The agent watches the S3 bucket `cbd.document-agent`. It takes each file placed under `source/`, converts it to PDF with [ConvertAPI](https://www.convertapi.com/), and writes the result to `target/<name>.pdf`. The ConvertAPI response is saved next to it as `target/<name>.pdf.txt`. The source file is deleted afterwards, even if the conversion failed.

## Installation

```sh
npm install
```

## Running

```sh
node main.js
```

A health endpoint on `GET /` returns `OK <timestamp>`, or the last error as JSON.

## Environment variables

Set these in a `.env` file at the project root (it is not committed):

| Variable          | Required | Description                                          | Sample                 |
| ----------------- | -------- | ---------------------------------------------------- | ---------------------- |
| `CONVERT_API_KEY` | Yes      | ConvertAPI secret used for the conversions           | `your-convertapi-key`  |
| `AWS_ACCESS_ID`   | Yes      | AWS access key ID with access to the S3 bucket       | `AKIAXXXXXXXXXXXXXXXX` |
| `AWS_ACCESS_KEY`  | Yes      | AWS secret access key                                | `xxxxxxxxxxxxxxxxxxxx` |
| `PORT`            | No       | HTTP port for the health endpoint (default `8080`)   | `8080`                 |

```sh
CONVERT_API_KEY=your-convertapi-key
AWS_ACCESS_ID=AKIAXXXXXXXXXXXXXXXX
AWS_ACCESS_KEY=xxxxxxxxxxxxxxxxxxxx
PORT=8080
```
