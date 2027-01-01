const express = require('express');
const app = express();
app.use(express.json());

app.get('/users/v1/users', (req, res) => res.json({ users: [], role: req.query.role }));
app.get('/users/v1/users/:userId', (req, res) => res.json({ id: req.params.userId }));
app.post('/users/v1/users', (req, res) => res.status(201).json(req.body));
app.put('/users/v1/users/:userId', createOrUpdate);
app.delete('/users/v1/users/:userId', (req, res) => res.status(204).end());
app.get('/users/v1/users/:userId/sessions', (req, res) => res.json({ sessions: [], requestId: req.get('X-Request-Id') }));

function createOrUpdate(req, res) {
  res.json({ ...req.body, id: req.params.userId });
}

module.exports = app;
