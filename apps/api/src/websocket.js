const WebSocket = require('ws');
const prisma = require('./lib/prisma');

// setupWebSocket: attaches the WebSocket server to the existing HTTP server
// Called once at startup in index.js
//
// Clients connect to: ws://localhost:3001/ws/logs/<deploymentId>
// The server polls the database every 2 seconds and streams new log lines to the client
function setupWebSocket(server) {
  // We attach to the HTTP server so WebSocket and REST share the same port (3001)
  // No need to open a second port or configure two nginx upstreams
  const wss = new WebSocket.Server({ server });

  wss.on('connection', (ws, req) => {
    // Parse the deploymentId from the URL path: /ws/logs/abc-123 → abc-123
    const match = req.url.match(/^\/ws\/logs\/(.+)$/);

    if (!match) {
      // Tell the client what happened before closing
      ws.send(JSON.stringify({
        type: 'error',
        message: 'Invalid path. Connect to /ws/logs/<deploymentId>',
      }));
      ws.close(1008, 'Invalid path');
      return;
    }

    const deploymentId = match[1];
    console.log('WebSocket client connected for deployment:', deploymentId);

    // TODO: add authentication here before going to production
    // Right now anyone who knows the deploymentId can connect
    // Fix: pass the JWT as a query param and verify it here:
    //   const token = new URLSearchParams(req.url.split('?')[1]).get('token');
    //   const decoded = jwt.verify(token, process.env.JWT_SECRET);
    //   then check the deployment belongs to decoded.userId

    startStreaming(ws, deploymentId);
  });

  console.log('WebSocket server ready — connect to ws://localhost:<PORT>/ws/logs/<deploymentId>');
}

// startStreaming: polls the database every 2 seconds and pushes new log lines to the client
// This is the simplest possible implementation — no Redis, no pub/sub, just polling.
//
// Why polling instead of Redis pub/sub?
// For a portfolio project or small team, polling every 2 seconds works fine.
// The database query is lightweight (SELECT two columns by primary key).
// At scale, you'd switch to Redis pub/sub: the builder publishes log chunks to a Redis channel,
// and the WebSocket server subscribes and forwards them immediately with zero polling delay.
// But Redis adds infrastructure complexity (another service to run, monitor, and pay for).
// Polling is the right starting point.
async function startStreaming(ws, deploymentId) {
  // Track how many characters of logs we've already sent
  // On each poll we only send the NEW portion beyond this offset
  let lastLogLength = 0;

  const interval = setInterval(async () => {
    // Don't poll if the client already closed the connection
    if (ws.readyState !== WebSocket.OPEN) {
      clearInterval(interval);
      return;
    }

    try {
      const deployment = await prisma.deployment.findUnique({
        where: { id: deploymentId },
        // Only fetch what we need — avoids pulling full project data on every poll
        select: { status: true, buildLogs: true },
      });

      if (!deployment) {
        ws.send(JSON.stringify({ type: 'error', message: 'Deployment not found' }));
        ws.close();
        clearInterval(interval);
        return;
      }

      const logs = deployment.buildLogs || '';

      // Only send bytes that arrived since the last poll
      if (logs.length > lastLogLength) {
        const newContent = logs.slice(lastLogLength);
        ws.send(JSON.stringify({ type: 'log', data: newContent }));
        lastLogLength = logs.length;
      }

      // Build finished — send the final status and close cleanly
      if (deployment.status === 'READY' || deployment.status === 'FAILED') {
        ws.send(JSON.stringify({ type: 'done', status: deployment.status }));
        ws.close();
        clearInterval(interval);
        console.log(`WebSocket stream ended for deployment ${deploymentId}: ${deployment.status}`);
      }

    } catch (err) {
      console.error('WebSocket poll error for', deploymentId, ':', err.message);
      ws.send(JSON.stringify({ type: 'error', message: 'Failed to fetch logs from database' }));
      ws.close();
      clearInterval(interval);
    }

  }, 2000); // 2 second polling interval

  // Clean up the interval if the client disconnects before the build finishes
  ws.on('close', () => {
    clearInterval(interval);
    console.log('WebSocket client disconnected for deployment:', deploymentId);
  });
}

module.exports = { setupWebSocket };
