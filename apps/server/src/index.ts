import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { meetingsRouter } from './routes/meetings.js';
import { botRouter } from './routes/bot.js';
import { adminRouter } from './routes/admin.js';
import { attachWebSocketGateway } from './ws/gateway.js';
import { startReminderScheduler } from './calendar/service.js';
import { startAutoBotScheduler } from './bot/scheduler.js';

const app = express();

app.use(
  cors({
    origin: [config.corsOrigin, 'http://localhost:3000', /\.vercel\.app$/],
    credentials: true,
  })
);
app.use(express.json({ limit: '10mb' }));
app.use('/api', meetingsRouter);
app.use('/api', botRouter);
app.use('/api', adminRouter);

const server = http.createServer(app);
attachWebSocketGateway(server);

server.listen(config.port, () => {
  startReminderScheduler();
  startAutoBotScheduler();
  console.log(`Vinxa API & WebSocket server listening on http://localhost:${config.port}`);
});
