const jwt = require('jsonwebtoken');

// requireAuth: middleware that checks the JWT on protected routes
// Usage: router.get('/me', requireAuth, (req, res) => { ... })
function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;

  // The header should look like: "Authorization: Bearer eyJhbGci..."
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No token provided. Send it as: Authorization: Bearer <token>' });
  }

  // Pull the actual token out from "Bearer <token>"
  const token = authHeader.split(' ')[1];

  try {
    // jwt.verify throws if the token is expired or the signature doesn't match
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Attach the user info to the request so route handlers can use it
    // We only put id and email in the token — never sensitive fields
    req.user = { id: decoded.id, email: decoded.email };

    next();
  } catch (err) {
    console.log('JWT verification failed:', err.message);
    return res.status(401).json({ error: 'Invalid or expired token. Please log in again.' });
  }
}

module.exports = requireAuth;
