import 'dotenv/config';
import { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import ConvertAPI   from 'convertapi';
import fs           from 'node:fs/promises';
import http         from 'node:http';
import path         from 'node:path';
import { format }   from 'node:util';
import temp         from 'temp';

stampConsole();

var convertapi    = ConvertAPI(process.env.CONVERT_API_KEY, {
    baseUri:           process.env.CONVERT_API_BASE_URI, // tests point this at a mock; unset = the real service
    conversionTimeout: 2*60, // 2 minutes
    uploadTimeout:     2*60,
    downloadTimeout:   2*60
});

var BUCKET   = process.env.S3_BUCKET || 'cbd.document-agent';
let lastError = null;

// Region, credentials and endpoint come from the SDK's standard sources: AWS_PROFILE, AWS_REGION,
// AWS_ACCESS_KEY_ID, AWS_ENDPOINT_URL_S3, container roles...
// A custom S3 endpoint only ever means an emulator (the tests use Floci). Emulators cannot serve
// <bucket>.<host> addresses, so path-style URLs are used there.
var S3 = new S3Client({ forcePathStyle: !!(process.env.AWS_ENDPOINT_URL_S3 || process.env.AWS_ENDPOINT_URL) });

//============================================================
//
//
//============================================================
async function mainLoop() {

    let nextLoop = 60*1000;

    try {

        if(await poll())
            nextLoop = 5*1000;

        lastError = null;

    } catch (error) {

        nextLoop = 15*1000;

        lastError = error;

        if(error.stack) {
            lastError = {
                message: error.message,
                stack : error.stack
            }
        }

        // Message only: the full error can carry the HTTP request, including the ConvertAPI secret in its URL.
        // The stack is still available on the health endpoint.
        console.error(`[ERROR] ${error.message || error}`);
    }

    setTimeout(mainLoop, nextLoop);
}


//============================================================
//
//
//============================================================
async function poll() {

    console.log('polling...');

    let { Contents = [] } = await S3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: 'source/', MaxKeys: 2 }));

    if(Contents.length>1) {
        await processKey(Contents[1].Key);
        return true;
    }

    return false;
}

//============================================================
//
//
//============================================================
async function processKey(key) {

    console.log(`[info] Processing ${key}...`);

    let keyParts   = path.parse(key);
    let tempPath   = temp.path();
    let sourceFile = `${tempPath}${keyParts.ext}`;
    let targetFile = `${tempPath}.pdf`;
    let targetKey  = `target/${keyParts.name}.pdf`;

    // GET SOURCE FILE

    let source = await S3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    await fs.writeFile(sourceFile, await source.Body.transformToByteArray());

    let md5 = source.ETag.replace(/"/g, '');

    console.log(`${sourceFile} -> ${targetFile}`);

    try {

        // GENERATE PDF

        let result = await convertapi.convert('pdf', { File: sourceFile });
        let { response }   = result;

        // SAVE LOCALY
        await result.file.save(targetFile);

        // UPLOAD TARGET

        let targetData = await fs.readFile(targetFile);

        await S3.send(new PutObjectCommand({ Bucket: BUCKET, Key: targetKey, Body: targetData, Metadata: { md5: md5 } }));
        await S3.send(new PutObjectCommand({ Bucket: BUCKET, Key: targetKey+'.txt', Body: JSON.stringify(response, null,'  ') }));
    }
    catch(err) {
        console.error(`[error] Processing ${key}... ${err.message || err}`);
        throw err
    }
    finally {
        // DELETE SOURCE
        await S3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    }

    console.log(`[info] Processing ${key}... DONE`);

}

//============================================================
//============================================================
//============================================================
//============================================================
/**
 * Prefixes console output with a timestamp and level, e.g. "[Mon 07 09:40:28] [LOG]   polling...".
 */
function stampConsole() {

    const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const pad  = n => String(n).padStart(2, '0');

    for (const method of ['log', 'info', 'warn', 'error']) {

        const write = console[method].bind(console);
        const level = `[${method.toUpperCase()}]`.padEnd(7);

        console[method] = (...args) => {
            const d = new Date();
            write(`[${DAYS[d.getDay()]} ${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}] ${level} ${format(...args)}`);
        };
    }
}

/**
 * Checks the configuration, then starts the polling loop and the health endpoint.
 * @throws {Error} when no AWS region can be resolved
 */
async function start() {

    // The region provider throws if neither AWS_REGION nor the profile defines one.
    console.info(`info: Using bucket ${BUCKET} in ${await S3.config.region()}`);

    mainLoop();

    var server = http.createServer(function(req, res) {

        if(req.method !== 'GET' || req.url !== '/') {
            res.writeHead(404).end();
            return;
        }

        if(lastError) {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ date: new Date(), error: lastError }));
            return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`OK\n${new Date().toISOString()}`);
    });

    server.listen(process.env.PORT || 8080, '0.0.0.0', function(){
        console.info('info: Listening on %j', this.address());
    });
}

start().catch(err => {
    console.error(`[FATAL] ${err.message || err}`);
    process.exit(1);
});
