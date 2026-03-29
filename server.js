// server.js - Express server for Bug Tracker with Clerk API integration

require('dotenv').config();

const express = require('express');
const path = require('path');
const { createClerkClient } = require('@clerk/backend');

const app = express();
const PORT = 3000;

// JSON body parsing
app.use(express.json());

// Serve static files from the "public" directory
app.use(express.static(path.join(__dirname, 'public')));

// Initialize Clerk Backend client
const clerk = createClerkClient({
  secretKey: process.env.CLERK_SECRET_KEY,
});

// /config endpoint returns only public-safe keys
app.get('/config', (req, res) => {
  const config = {
    clerkPublishableKey: process.env.CLERK_PUBLISHABLE_KEY,
    firebase: {
      apiKey: process.env.FIREBASE_API_KEY,
      authDomain: process.env.FIREBASE_AUTH_DOMAIN,
      projectId: process.env.FIREBASE_PROJECT_ID,
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
      messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
      appId: process.env.FIREBASE_APP_ID,
    },
  };
  res.json(config);
});

// GET /api/users — Fetch all Clerk users (for assignment dropdown)
app.get('/api/users', async (req, res) => {
  try {
    if (!process.env.CLERK_SECRET_KEY || process.env.CLERK_SECRET_KEY === 'your_clerk_secret_key_here') {
      return res.status(503).json({ error: 'CLERK_SECRET_KEY not configured' });
    }
    const response = await clerk.users.getUserList({ limit: 100 });
    const users = response.data.map(u => {
      const emailObj = u.emailAddresses?.[0]?.emailAddress || '';
      const fallbackRole = emailObj === 'admin@gmail.com' ? 'admin' : 'tester';
      const rawRole = u.publicMetadata?.role;
      return {
        id: u.id,
        firstName: u.firstName || '',
        lastName: u.lastName || '',
        fullName: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Unknown',
        email: emailObj,
        imageUrl: u.imageUrl || '',
        role: rawRole ? rawRole.toString().toLowerCase() : fallbackRole,
      };
    });
    res.json(users);
  } catch (err) {
    console.error('Error fetching users:', err.message);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// POST /api/set-role — Set user role in Clerk public metadata (admin only)
app.post('/api/set-role', async (req, res) => {
  try {
    if (!process.env.CLERK_SECRET_KEY || process.env.CLERK_SECRET_KEY === 'your_clerk_secret_key_here') {
      return res.status(503).json({ error: 'CLERK_SECRET_KEY not configured' });
    }
    const { targetUserId, role, requestingUserId } = req.body;

    if (!targetUserId || !role || !requestingUserId) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const validRoles = ['admin', 'manager', 'developer', 'tester'];
    if (!validRoles.includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }

    // Verify the requesting user is an admin
    const requestingUser = await clerk.users.getUser(requestingUserId);
    const reqEmail = requestingUser.emailAddresses?.[0]?.emailAddress;
    const isSuperAdmin = reqEmail === 'admin@gmail.com';
    
    if (requestingUser.publicMetadata?.role !== 'admin' && !isSuperAdmin) {
      return res.status(403).json({ error: 'Only admins can set roles' });
    }

    // Update target user's role
    await clerk.users.updateUser(targetUserId, {
      publicMetadata: { role },
    });

    res.json({ success: true, userId: targetUserId, role });
  } catch (err) {
    console.error('Error setting role:', err.message);
    res.status(500).json({ error: 'Failed to set role' });
  }
});

app.listen(PORT, () => {
  console.log(`Bug Tracker running at http://localhost:${PORT}`);
});
