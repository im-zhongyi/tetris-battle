import type { Server } from 'node:http';
import { defineConfig } from 'vite';
import { attachMatchServer } from './server/ws.ts';

export default defineConfig({
  plugins: [
    {
      name: 'tetris-match-server',
      // `npm run dev` / `npm run preview` also host the 1v1 matches.
      configureServer(server) {
        if (server.httpServer) attachMatchServer(server.httpServer as Server);
      },
      configurePreviewServer(server) {
        attachMatchServer(server.httpServer as Server);
      },
    },
  ],
});
