const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = 3000;
const HOST = '0.0.0.0'; // Essential to listen to iPhone hotspot interface

// 1. HTTP Server to serve the single-page web app
const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url === '/index.html') {
        fs.readFile(path.join(__dirname, 'index.html'), (err, data) => {
            if (err) {
                res.writeHead(500);
                return res.end('Error loading index.html');
            }
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(data);
        });
    } else {
        res.writeHead(404);
        res.end('Not Found');
    }
});

// 2. Minimal WebSocket Server built directly on top of HTTP (No external dependencies)
const clients = new Set();

server.on('upgrade', (req, socket, head) => {
    if (req.headers['upgrade'] !== 'websocket') {
        socket.destroy();
        return;
    }

    // Perform the WebSocket handshake
    const key = req.headers['sec-websocket-key'];
    const hash = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    
    socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${hash}\r\n\r\n`
    );

    clients.add(socket);

    socket.on('data', (buffer) => {
        // Decode the basic incoming WebSocket frame data
        const firstByte = buffer[0];
        const isFinalFrame = (firstByte & 0x80) !== 0;
        const opCode = firstByte & 0x0F;

        if (opCode === 0x8) { // Client disconnected
            clients.delete(socket);
            return;
        }

        if (opCode === 0x1) { // Text frame
            let len = buffer[1] & 0x7F;
            let maskStart = 2;
            if (len === 126) maskStart = 4;
            else if (len === 127) maskStart = 10;

            const masks = buffer.slice(maskStart, maskStart + 4);
            const dataStart = maskStart + 4;
            const payload = buffer.slice(dataStart);
            const decoded = Buffer.alloc(payload.length);

            for (let i = 0; i < payload.length; i++) {
                decoded[i] = payload[i] ^ masks[i % 4];
            }

            // Broadcast the signaling message to all *other* connected clients
            for (let client of clients) {
                if (client !== socket && client.writable) {
                    // Construct a basic raw unfragmented text WebSocket frame to send out
                    const replyStr = decoded.toString();
                    const replyBuffer = Buffer.from(replyStr);
                    const meta = Buffer.alloc(2);
                    meta[0] = 0x81; // Final frame, text
                    meta[1] = replyBuffer.length; // Assumes small message payload (<126 bytes)
                    client.write(Buffer.concat([meta, replyBuffer]));
                }
            }
        }
    });

    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => clients.delete(socket));
});

server.listen(PORT, HOST, () => {
    console.log(`🚀 Server running on your iPhone Hotspot network!`);
    console.log(`👉 Tell connected devices to open: http://172.20.10.1:${PORT}`);
});