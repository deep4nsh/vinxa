import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { meetingsRouter } from './routes/meetings.js';
import { attachWebSocketGateway } from './ws/gateway.js';
import { startReminderScheduler } from './calendar/service.js';

const app = express();

app.use(
  cors({
    origin: config.corsOrigin,
    credentials: true,
  })
);
app.use(express.json({ limit: '10mb' }));
app.use('/api', meetingsRouter);

const server = http.createServer(app);
attachWebSocketGateway(server);

server.listen(config.port, () => {
  startReminderScheduler();
  console.log(`Vinxa API & WebSocket server listening on http://localhost:${config.port}`);
});
