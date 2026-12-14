const express = require('express');
const app = express();
app.get('/gateway/health', (req, res) => res.send('ok'));
app.post('/gateway/sessions', (req, res) => res.json({}));
module.exports = app;
