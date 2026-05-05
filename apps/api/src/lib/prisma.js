const { PrismaClient } = require('@prisma/client');

// We only create ONE PrismaClient for the whole app
// Each PrismaClient holds a pool of database connections
// If we made a new one per request we'd run out of connections very quickly
let prisma;

if (process.env.NODE_ENV === 'production') {
  prisma = new PrismaClient();
} else {
  // In development, nodemon restarts the server on file changes
  // That creates a new module scope each time, but global persists
  // So we store the client on global to reuse the same connection pool
  if (!global.prisma) {
    global.prisma = new PrismaClient({
      // log every query in development so we can see what SQL Prisma is generating
      log: ['query', 'warn', 'error'],
    });
  }
  prisma = global.prisma;
}

module.exports = prisma;
