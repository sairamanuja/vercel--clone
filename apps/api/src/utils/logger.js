// Simple logger wrapper around console.log
// Wrapping console.log means we can later swap to a real logger (like winston or pino)
// without changing every file that logs something

function log(level, message, data = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...data,
  };

  // console.log outputs to stdout which CloudWatch picks up automatically in ECS
  console.log(JSON.stringify(entry));
}

const logger = {
  info: (message, data) => log('info', message, data),
  warn: (message, data) => log('warn', message, data),
  error: (message, data) => log('error', message, data),
};

module.exports = logger;
