/** Production server: serves the built game from dist/ and hosts 1v1 matches on the same port. */
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import sirv from 'sirv';
import { attachMatchServer } from './ws.ts';

const port = Number(process.env.PORT) || 8080;
// Local only by default; set HOST=0.0.0.0 to let other machines connect.
const host = process.env.HOST || '127.0.0.1';

const serve = sirv(fileURLToPath(new URL('../dist', import.meta.url)));
const http = createServer((req, res) => serve(req, res));
attachMatchServer(http);
http.listen(port, host, () => console.log(`Tetris Battle on http://${host}:${port}`));
