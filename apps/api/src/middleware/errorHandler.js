// Global error handler - Express calls this when any route calls next(err)
// Having one central place to handle errors means we don't repeat try/catch everywhere
function errorHandler(err, req, res, next) {
  console.error('Unhandled error:', err.message);
  console.error(err.stack);

  // Don't leak internal error details to the client in production
  // The console.error above still logs the full error for us to debug
  const isDev = process.env.NODE_ENV !== 'production';

  res.status(err.statusCode || 500).json({
    error: isDev ? err.message : 'Internal server error',
    // Only include stack trace in development - never expose it in production
    stack: isDev ? err.stack : undefined,
  });
}

module.exports = errorHandler;
