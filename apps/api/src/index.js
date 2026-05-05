require('dotenv').config();

const http = require('http');
const express = require('express');
const cors = require('cors');

const authRoutes = require('./routes/auth');
const deploymentRoutes = require('./routes/deployments');
const projectRoutes = require('./routes/projects');
const webhookRoutes = require('./routes/webhook');
const internalRoutes = require('./routes/internal');
const errorHandler = require('./middleware/errorHandler');
const { setupWebSocket } = require('./websocket');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true,
}));

// Webhook MUST come before express.json() — needs the raw request body bytes
// to verify GitHub's HMAC-SHA256 signature. Once json() runs, the raw bytes are gone.
app.use('/webhook', webhookRoutes);

app.use(express.json());

app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use('/auth', authRoutes);
app.use('/api/deployments', deploymentRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/internal', internalRoutes);

app.use(errorHandler);

// Create an HTTP server manually instead of calling app.listen()
// We need a reference to the raw HTTP server so we can attach the WebSocket server to it.
// app.listen() creates the server internally and doesn't expose it.
const server = http.createServer(app);

// Attach WebSocket to the same server — same port, different protocol upgrade
setupWebSocket(server);

server.listen(PORT, () => {
  console.log(`API server started on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`Frontend URL: ${process.env.FRONTEND_URL || 'http://localhost:3000'}`);
  console.log(`WebSocket logs: ws://localhost:${PORT}/ws/logs/<deploymentId>`);
});
