// End-to-end tests: runs main.js against a Floci S3 emulator and a mock ConvertAPI.
//
//   docker run -d --rm -p 4566:4566 floci/floci:2.6.0
//   npm test
//
// FLOCI_ENDPOINT overrides the emulator URL (default http://localhost:4566).
// AGENT_LOGS=1 prints the agent's output; otherwise it is shown only when a test fails.

import { describe, before, after, test } from 'node:test';
import assert        from 'node:assert/strict';
import { spawn }     from 'node:child_process';
import net           from 'node:net';
import path          from 'node:path';
import { S3Client, CreateBucketCommand, ListObjectsV2Command, PutObjectCommand, GetObjectCommand,
         HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { startMockConvertApi, PDF_BODY } from './mock-convert-api.js';

const BUCKET         = 'document-agent-test';
const FLOCI_ENDPOINT = process.env.FLOCI_ENDPOINT || 'http://localhost:4566';

// Lexical order is processing order: the agent handles one source key per loop.
const FAIL_KEY    = 'source/a-broken.docx';
const SUCCESS_KEY = 'source/b-report.docx';

// The failure test makes the agent log a full HTTP error object, so its output is held back unless needed.
const agentLogs = [];
let   failed    = false;

function it(name, fn) {
    return test(name, async () => {
        try {
            return await fn();
        } catch (err) {
            failed = true;
            throw err;
        }
    });
}

const s3 = new S3Client({
    region:         'us-east-1',
    endpoint:       FLOCI_ENDPOINT,
    forcePathStyle: true,
    credentials:    { accessKeyId: 'test', secretAccessKey: 'test' }
});

const S3 = {
    putObject:    input => s3.send(new PutObjectCommand(input)),
    getObject:    input => s3.send(new GetObjectCommand(input)),
    headObject:   input => s3.send(new HeadObjectCommand(input)),
    deleteObject: input => s3.send(new DeleteObjectCommand(input))
};

describe('document agent', () => {

    let mockApi, agent, healthUrl;
    let successEtag;

    before(async () => {

        await resetBucket();

        // The agent assumes listObjects returns the source/ folder placeholder first.
        await S3.putObject({ Bucket: BUCKET, Key: 'source/', Body: '' });
        await S3.putObject({ Bucket: BUCKET, Key: FAIL_KEY,    Body: 'FAIL - the mock refuses to convert this' });
        const put = await S3.putObject({ Bucket: BUCKET, Key: SUCCESS_KEY, Body: 'a word document' });
        successEtag = put.ETag.replace(/"/g, '');

        mockApi = await startMockConvertApi();

        const port = await getFreePort();
        healthUrl  = `http://localhost:${port}/`;

        // Every variable is set explicitly so a local .env (loaded by dotenv, which never overrides) or an
        // AWS profile cannot point the agent at the real bucket or the real ConvertAPI.
        const { AWS_PROFILE, AWS_SESSION_TOKEN, ...env } = process.env;

        agent = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'main.js')], {
            env: {
                ...env,
                PORT:                                String(port),
                S3_BUCKET:                           BUCKET,
                S3_FORCE_PATH_STYLE:                 'true',
                AWS_REGION:                          'us-east-1',
                AWS_ENDPOINT_URL_S3:                 FLOCI_ENDPOINT,
                AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'false',
                AWS_ACCESS_KEY_ID:                   'test',
                AWS_SECRET_ACCESS_KEY:               'test',
                CONVERT_API_KEY:                     'test',
                CONVERT_API_BASE_URI:                mockApi.baseUri
            },
            stdio: ['ignore', 'pipe', 'pipe']
        });

        agent.stdout.on('data', data => agentLogs.push(data));
        agent.stderr.on('data', data => agentLogs.push(data));
    });

    after(async () => {
        if (agent) agent.kill();
        if (failed || process.env.AGENT_LOGS)
            process.stderr.write(`\n----- agent output -----\n${Buffer.concat(agentLogs)}------------------------\n`);
        if (mockApi) await mockApi.close();
    });

    it('health endpoint answers', async () => {
        const res = await waitFor(() => fetch(healthUrl).catch(() => null));
        assert.equal(res.status, 200);
    });

    it('a failed conversion still deletes the source', async () => {
        await waitFor(async () => !(await exists(FAIL_KEY)));
    });

    it('the health endpoint reports the last error', async () => {
        // The agent waits 15s after an error, so the error stays visible until the next loop.
        const body = await waitFor(async () => {
            const text = await (await fetch(healthUrl)).text();
            return text.startsWith('{') && JSON.parse(text);
        }, 10000);

        assert.match(JSON.stringify(body.error), /Mock conversion failure|500/);
    });

    it('a failed conversion writes no PDF', async () => {
        assert.equal(await exists('target/a-broken.pdf'),     false);
        assert.equal(await exists('target/a-broken.pdf.txt'), false);
    });

    it('a successful conversion uploads the PDF and deletes the source', async () => {
        await waitFor(async () => !(await exists(SUCCESS_KEY)), 40000);

        const pdf = await S3.getObject({ Bucket: BUCKET, Key: 'target/b-report.pdf' });
        assert.equal(await pdf.Body.transformToString(), PDF_BODY);
    });

    it('the PDF carries the source ETag as md5 metadata', async () => {
        const pdf = await S3.headObject({ Bucket: BUCKET, Key: 'target/b-report.pdf' });
        assert.equal(pdf.Metadata.md5, successEtag);
    });

    it('the ConvertAPI response is saved next to the PDF', async () => {
        const txt      = await S3.getObject({ Bucket: BUCKET, Key: 'target/b-report.pdf.txt' });
        const response = JSON.parse(await txt.Body.transformToString());

        assert.equal(response.ConversionCost, 1);
        assert.equal(response.Files[0].FileName, 'result.pdf');
    });

    it('ConvertAPI was called with upload, convert and download', () => {
        const calls = mockApi.requests.map(r => `${r.method} ${r.path.replace(/file-\d+/, 'ID')}`);

        assert.deepEqual(calls, [
            'POST /upload', 'POST /convert/docx/to/pdf',                         // a-broken: fails at convert
            'POST /upload', 'POST /convert/docx/to/pdf', 'GET /files/ID.pdf'     // b-report
        ]);
    });

    it('health endpoint returns OK once a loop succeeds', async () => {
        const text = await (await fetch(healthUrl)).text();
        assert.match(text, /^OK\n/);
    });
});

//============================================================

async function resetBucket() {
    try {
        await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
    } catch (err) {
        if (err.name !== 'BucketAlreadyOwnedByYou' && err.name !== 'BucketAlreadyExists')
            throw new Error(`Cannot create bucket ${BUCKET} at ${FLOCI_ENDPOINT} (is Floci running? ` +
                            `docker run -d --rm -p 4566:4566 floci/floci:2.6.0): ${err.message || err.name}`);
    }

    const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET }));
    for (const { Key } of Contents)
        await S3.deleteObject({ Bucket: BUCKET, Key });
}

async function exists(key) {
    try {
        await S3.headObject({ Bucket: BUCKET, Key: key });
        return true;
    } catch (err) {
        if (err.$metadata?.httpStatusCode === 404) return false;
        throw err;
    }
}

/**
 * Polls fn until it returns a truthy value, which is then returned.
 * @throws {Error} when fn stays falsy for timeoutMs
 */
async function waitFor(fn, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
        const value = await fn();
        if (value) return value;
        await new Promise(resolve => setTimeout(resolve, 250));
    }

    throw new Error(`Condition not met within ${timeoutMs}ms`);
}

function getFreePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
    });
}
