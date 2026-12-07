import 'dotenv/config';
import consoleStamp from 'console-stamp';
import AWS          from 'aws-sdk';
import ConvertAPI   from 'convertapi';
import express      from 'express';
import fs           from 'node:fs/promises';
import path         from 'node:path';
import { promisify } from 'node:util';
import temp         from 'temp';

consoleStamp(console, {pattern: 'ddd dd HH:MM:ss'});

var convertapi    = ConvertAPI(process.env.CONVERT_API_KEY, {
    baseUri:           process.env.CONVERT_API_BASE_URI, // tests point this at a mock; unset = the real service
    conversionTimeout: 2*60, // 2 minutes
    uploadTimeout:     2*60,
    downloadTimeout:   2*60
});

var BUCKET   = 'cbd.document-agent';
let lastError = null;

var S3 = new AWS.S3({
    accessKeyId:     process.env.AWS_ACCESS_ID,
    secretAccessKey: process.env.AWS_ACCESS_KEY,
    region: 'us-east-1',
    apiVersion: '2006-03-01',
    // Tests point this at a local S3 emulator (Floci); unset = real AWS.
    // Path style because emulators do not resolve <bucket>.<host> names.
    endpoint:         process.env.AWS_S3_ENDPOINT || undefined,
    s3ForcePathStyle: !!process.env.AWS_S3_ENDPOINT
});

// aws-sdk 2.2.9 predates .promise(), so its callback methods are wrapped.
S3.listObjects  = promisify(S3.listObjects .bind(S3));
S3.getObject    = promisify(S3.getObject   .bind(S3));
S3.putObject    = promisify(S3.putObject   .bind(S3));
S3.deleteObject = promisify(S3.deleteObject.bind(S3));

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

    let documents = await S3.listObjects({ Bucket: BUCKET, Prefix: 'source/', MaxKeys: 2 });

    if(documents.Contents.length>1) {
        await processKey(documents.Contents[1].Key);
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

    let source = await S3.getObject({ Bucket: BUCKET, Key: key });
    await fs.writeFile(sourceFile, source.Body);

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

        await S3.putObject({ Bucket: BUCKET, Key: targetKey, Body: targetData, Metadata: { md5: md5 } });
        await S3.putObject({ Bucket: BUCKET, Key: targetKey+'.txt', Body: JSON.stringify(response, null,'  ') });
    }
    catch(err) {
        console.error(`[error] Processing ${key}... ${err.message || err}`);
        throw err
    }
    finally {
        // DELETE SOURCE
        await S3.deleteObject({ Bucket: BUCKET, Key: key });
    }

    console.log(`[info] Processing ${key}... DONE`);

}

//============================================================
//============================================================
//============================================================
//============================================================
mainLoop();

var app = express();

app.get('/', function(req, res) {
    res.status(200).send(lastError ? { date: new Date(), error: lastError } : `OK\n${new Date().toISOString()}`);
});

app.listen(process.env.PORT || 8080, '0.0.0.0', function(){
    console.info('info: Listening on %j', this.address());
});
