"use strict";

const http = require('http');

const PDF_BODY = '%PDF-1.4\n% mock pdf\n';

/**
 * Minimal stand-in for the ConvertAPI v2 endpoints the convertapi client calls:
 * POST /upload, POST /convert/<from>/to/pdf, then GET on the returned file URL.
 * An uploaded file whose content contains "FAIL" makes the conversion return an error.
 *
 * @returns {Promise<{ baseUri: string, requests: object[], close: Function }>}
 */
function startMockConvertApi() {

    const uploads  = new Map();
    const requests = [];
    let   nextId   = 1;

    const server = http.createServer((req, res) => {

        const chunks = [];

        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => {

            const url  = new URL(req.url, 'http://localhost');
            const body = Buffer.concat(chunks);

            requests.push({ method: req.method, path: url.pathname });

            if (req.method === 'POST' && url.pathname === '/upload') {
                const fileId   = `file-${nextId++}`;
                const fileName = decodeURIComponent((req.headers['content-disposition'] || '').split("''")[1] || 'file');

                uploads.set(fileId, body.toString());

                return sendJson(res, 200, { FileId: fileId, FileName: fileName, FileExt: fileName.split('.').pop() });
            }

            const convert = url.pathname.match(/^\/convert\/([^/]+)\/to\/pdf$/);

            if (req.method === 'POST' && convert) {
                const fileId  = new URLSearchParams(body.toString()).get('File');
                const content = uploads.get(fileId);

                if (content === undefined)   return sendJson(res, 400, { Code: 4000, Message: `Unknown file ${fileId}` });
                if (content.includes('FAIL')) return sendJson(res, 500, { Code: 5000, Message: 'Mock conversion failure' });

                return sendJson(res, 200, {
                    ConversionCost: 1,
                    Files: [{
                        FileName: 'result.pdf',
                        FileExt:  'pdf',
                        FileSize: PDF_BODY.length,
                        Url:      `http://localhost:${server.address().port}/files/${fileId}.pdf`
                    }]
                });
            }

            if (req.method === 'GET' && url.pathname.startsWith('/files/')) {
                res.writeHead(200, { 'Content-Type': 'application/pdf' });
                return res.end(PDF_BODY);
            }

            sendJson(res, 404, { Code: 4040, Message: `No mock for ${req.method} ${url.pathname}` });
        });
    });

    return new Promise(resolve => {
        server.listen(0, '127.0.0.1', () => resolve({
            baseUri:  `http://localhost:${server.address().port}/`,
            requests,
            close:    () => new Promise(done => server.close(done))
        }));
    });
}

function sendJson(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
}

module.exports = { startMockConvertApi, PDF_BODY };
