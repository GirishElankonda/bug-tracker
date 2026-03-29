// server.js - Express server for Bug Tracker

// Load environment variables from .env
require('dotenv').config();

const express = require('express');
const path = require('path');

const app = express();
const PORT = 3000;

// Serve static files from the "public" directory
app.use(express.static(path.join(__dirname, 'public')));

// /config endpoint returns only public‑safe keys
app.get('/config', (req, res) => {
  const config = {
    clerkPublishableKey: process.env.CLERK_PUBLISHABLE_KEY,
    firebase: {
      apiKey: process.env.FIREBASE_API_KEY,
      authDomain: process.env.FIREBASE_AUTH_DOMAIN,
      projectId: process.env.FIREBASE_PROJECT_ID,
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
      messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
      appId: process.env.FIREBASE_APP_ID
    }
  };
  res.json(config);
});

app.listen(PORT, () => {
  console.log(`Bug Tracker running at http://localhost:${PORT}`);
});
