// Mol Bhav — local server (Root folder setup)
require('dotenv').config();
const express = require('express');
const path = require('path'); // Added for safe file paths

const app = express();
app.use(express.json());

// Serves ALL files (HTML, CSS, JS, IMAGES) from the current root folder
app.use(express.static(__dirname));

// Explicitly serve index.html when visiting http://localhost:3000/
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Groq API Proxy (shared with the Vercel function in api/chat.js)
app.post('/api/chat', require('./api/_handler'));

// Local run: `npm start` -> http://localhost:3000
// (Vercel ignores this block and uses module.exports below.)
if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log('Running at http://localhost:' + port));
}

module.exports = app;