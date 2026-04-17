/**
 * src/index.ts — NoteXam Backend Server
 *
 * Routes:
 *   GET  /health              → Server status check
 *   POST /api/exam/generate   → AI MCQ questions (OpenAI)
 *   GET  /api/exam/questions  → DB questions (Supabase)
 *   POST /api/exam/save-result → Save result
 *   GET  /api/exam/results/:uid → User results
 *   POST /api/roadmap/generate → Career roadmap (Groq)
 *   POST /api/guru/steps      → Step-by-step solution
 *   POST /api/guru/reply      → Quick reply
 *   POST /api/guru/chat       → Multi-turn chatbot
 *   POST /api/voice/tts       → Text to Speech
 *   POST /api/voice/stt       → Speech to Text
 */

import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';

import { requireApiKey } from './middleware/auth';
import examRouter     from './routes/exam';
import roadmapRouter  from './routes/roadmap';
import guruRouter     from './routes/guru';
import voiceRouter    from './routes/voice';

const app  = express();
const PORT = process.env.PORT ?? 4000;

// ── CORS ──────────────────────────────────────────────────────────────────────
// Expo app se aane wale requests allow karo
app.use(cors({
  origin: '*',   // Production mein apna domain daalo: 'https://yourapp.com'
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'x-api-key', 'Authorization'],
}));

// ── Body parsers ──────────────────────────────────────────────────────────────
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ── Rate limiting ─────────────────────────────────────────────────────────────
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  max:      100,               // 100 requests per window per IP
  message:  { error: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders:   false,
});

// AI routes ke liye stricter limit
const aiLimiter = rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  max:      20,          // 20 AI requests per minute
  message:  { error: 'Too many AI requests. Wait a moment.' },
});

app.use(limiter);

// ── Auth middleware (all routes) ──────────────────────────────────────────────
app.use(requireApiKey);

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({
    status:    'ok',
    server:    'NoteXam Backend',
    version:   '1.0.0',
    timestamp: new Date().toISOString(),
    env: {
      openai:  !!process.env.OPENAI_API_KEY ? 'configured ✅' : 'missing ❌',
      groq:    !!process.env.GROQ_API_KEY   ? 'configured ✅' : 'missing ❌',
      supabase:!!process.env.SUPABASE_SERVICE_ROLE_KEY ? 'configured ✅' : 'missing ❌',
    },
  });
});

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/api/exam',    aiLimiter, examRouter);
app.use('/api/roadmap', aiLimiter, roadmapRouter);
app.use('/api/guru',    aiLimiter, guruRouter);
app.use('/api/voice',   aiLimiter, voiceRouter);

// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// ── Global error handler ──────────────────────────────────────────────────────
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[Server Error]', err?.message ?? err);
  res.status(500).json({ error: err?.message || 'Internal server error' });
});

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════╗
║   NoteXam Backend Server             ║
║   Running on: http://localhost:${PORT}  ║
╚══════════════════════════════════════╝

Endpoints:
  GET  /health
  POST /api/exam/generate
  GET  /api/exam/questions
  POST /api/exam/save-result
  GET  /api/exam/results/:uid
  POST /api/roadmap/generate
  POST /api/guru/steps
  POST /api/guru/reply
  POST /api/guru/chat
  POST /api/voice/tts
  POST /api/voice/stt
  `);
});

export default app;