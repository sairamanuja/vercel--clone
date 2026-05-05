const express = require('express');
const axios = require('axios');
const jwt = require('jsonwebtoken');
const prisma = require('../lib/prisma');
const requireAuth = require('../middleware/auth');

const router = express.Router();

// GET /auth/github
// Step 1: send the user to GitHub to log in and approve our app
// GitHub will ask them "do you want to give this app access to your account?"
router.get('/github', (req, res) => {
  const params = new URLSearchParams({
    client_id: process.env.GITHUB_CLIENT_ID,
    redirect_uri: process.env.GITHUB_CALLBACK_URL,
    // "repo" scope lets us clone private repos for building
    scope: 'read:user user:email repo',
  });

  const githubAuthUrl = `https://github.com/login/oauth/authorize?${params}`;

  console.log('Redirecting user to GitHub OAuth...');
  res.redirect(githubAuthUrl);
});

// GET /auth/github/callback
// Step 2: GitHub sends the user back here with a one-time "code" in the URL
// We have to quickly swap that code for a real access token before it expires
router.get('/github/callback', async (req, res) => {
  const { code } = req.query;

  console.log('OAuth callback received from GitHub');

  if (!code) {
    // This happens if the user clicked "Cancel" on the GitHub permissions page
    return res.status(400).json({ error: 'No authorization code received from GitHub' });
  }

  try {
    // --- STEP 1: swap the code for an access token ---
    // The code is single-use and expires in 10 minutes, so we do this immediately
    console.log('Swapping code for access token...');

    const tokenRes = await axios.post(
      'https://github.com/login/oauth/access_token',
      {
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code: code,
        redirect_uri: process.env.GITHUB_CALLBACK_URL,
      },
      {
        // Tell GitHub we want JSON back, not the default URL-encoded format
        headers: { Accept: 'application/json' },
      }
    );

    const accessToken = tokenRes.data.access_token;

    if (!accessToken) {
      // GitHub returns an error object instead of a token if something went wrong
      console.error('GitHub token exchange failed:', tokenRes.data);
      return res.status(400).json({
        error: tokenRes.data.error_description || 'Failed to get access token from GitHub',
      });
    }

    // --- STEP 2: use the access token to fetch the user's GitHub profile ---
    console.log('Fetching profile from GitHub API...');

    const profileRes = await axios.get('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        // GitHub wants us to identify our app in the User-Agent header
        'User-Agent': 'vercel-clone-app',
      },
    });

    const githubUser = profileRes.data;

    // --- STEP 3: get the user's email ---
    // Some users set their email to private on GitHub, so it comes back null in the profile
    // In that case we have to call a separate endpoint to get it
    let email = githubUser.email;

    if (!email) {
      console.log('Email not in profile, fetching from /user/emails...');

      const emailRes = await axios.get('https://api.github.com/user/emails', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'User-Agent': 'vercel-clone-app',
        },
      });

      // The user might have multiple emails — we want the one marked as primary and verified
      const primaryEmail = emailRes.data.find(e => e.primary && e.verified);
      email = primaryEmail ? primaryEmail.email : null;
    }

    if (!email) {
      return res.status(400).json({
        error: 'Could not get a verified email from your GitHub account. Please make sure you have a verified email.',
      });
    }

    // --- STEP 4: save the user in our database ---
    // "upsert" = update if exists, create if new
    // This lets the same flow handle both signup and login
    console.log('Upserting user in database:', email);

    const user = await prisma.user.upsert({
      where: { githubId: String(githubUser.id) },
      update: {
        // Update these fields every login in case they changed their GitHub profile
        name: githubUser.name || githubUser.login,
        email: email,
        githubToken: accessToken, // TODO: encrypt before storing
        avatarUrl: githubUser.avatar_url,
      },
      create: {
        email: email,
        name: githubUser.name || githubUser.login,
        githubId: String(githubUser.id),
        githubToken: accessToken, // TODO: encrypt before storing
        avatarUrl: githubUser.avatar_url,
      },
    });

    console.log('User logged in:', user.email);

    // --- STEP 5: generate a JWT for the user ---
    // The frontend will store this and send it with every API request
    // We put the user's id and email in the payload — nothing secret
    // because JWT payloads are base64 encoded, not encrypted — anyone can decode them
    const jwtToken = jwt.sign(
      { id: user.id, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    // --- STEP 6: send the user back to the frontend with the token ---
    // The frontend /auth/callback page will read the token from the URL and save it
    const redirectUrl = `${process.env.FRONTEND_URL}/auth/callback?token=${jwtToken}`;
    res.redirect(redirectUrl);

  } catch (err) {
    console.error('OAuth callback error:', err.message);

    // In development, return the real error so we can debug
    // In production this would just say "something went wrong"
    res.status(500).json({ error: err.message });
  }
});

// GET /auth/me
// Returns the profile of whoever is currently logged in
// The requireAuth middleware runs first and puts user info on req.user
router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        email: true,
        name: true,
        avatarUrl: true,
        createdAt: true,
        // Never return githubToken or any other secret fields
      },
    });

    if (!user) {
      // This would only happen if someone deleted the account while still having a valid JWT
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ user });
  } catch (err) {
    console.error('Error in /auth/me:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
