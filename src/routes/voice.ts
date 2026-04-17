/**
 * src/routes/voice.ts
 *
 * POST /api/voice/tts   → Text to Speech (OpenAI tts-1)
 *                         Body: { text, lang? }
 *                         Returns: audio/mpeg binary stream
 *
 * POST /api/voice/stt   → Speech to Text (OpenAI Whisper)
 *                         Multipart form: audio file + lang
 *                         Returns: { transcript }
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } }); // 25 MB max

const OPENAI_KEY     = process.env.OPENAI_API_KEY ?? '';
const OPENAI_TTS_URL = 'https://api.openai.com/v1/audio/speech';
const OPENAI_STT_URL = 'https://api.openai.com/v1/audio/transcriptions';

const LANG_TO_WHISPER: Record<string, string> = {
  'hi-IN': 'hi',
  'en-IN': 'en',
  'od-IN': 'or',
  'bn-IN': 'bn',
  'hi':    'hi',
  'en':    'en',
  'or':    'or',
};

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/voice/tts
// Body: { text, lang?, voice? }
// Returns raw audio buffer (audio/mpeg)
// ─────────────────────────────────────────────────────────────────────────────
router.post('/tts', async (req: Request, res: Response): Promise<void> => {
  const { text, voice = 'nova' } = req.body;

  if (!text || !text.trim()) {
    res.status(400).json({ error: 'text required hai' });
    return;
  }

  if (!OPENAI_KEY) {
    res.status(500).json({ error: 'OPENAI_API_KEY not configured on server' });
    return;
  }

  // Chunk text if too long (OpenAI TTS max ~4096 chars per request)
  const MAX_LEN = 3800;
  const textToSpeak = text.slice(0, MAX_LEN);

  try {
    const response = await fetch(OPENAI_TTS_URL, {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${OPENAI_KEY}`,
      },
      body: JSON.stringify({
        model:           'tts-1',
        input:           textToSpeak,
        voice,
        response_format: 'mp3',
        speed:           1.0,
      }),
    });

    if (!response.ok) {
      const err = await response.text().catch(() => response.statusText);
      throw new Error(`TTS error ${response.status}: ${err}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());

    res.set({
      'Content-Type':   'audio/mpeg',
      'Content-Length': buffer.length.toString(),
      'Cache-Control':  'no-store',
    });
    res.send(buffer);

  } catch (e: any) {
    console.error('[TTS]', e?.message);
    res.status(500).json({ error: e?.message || 'TTS failed' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/voice/stt
// Multipart form: field "audio" (file) + field "lang" (string)
// Returns: { transcript }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/stt', upload.single('audio'), async (req: Request, res: Response): Promise<void> => {
  if (!req.file) {
    res.status(400).json({ error: 'audio file required hai (field name: audio)' });
    return;
  }

  if (!OPENAI_KEY) {
    res.status(500).json({ error: 'OPENAI_API_KEY not configured on server' });
    return;
  }

  const lang          = (req.body.lang as string) || 'hi-IN';
  const whisperLang   = LANG_TO_WHISPER[lang] ?? 'hi';
  const audioBuffer   = req.file.buffer;
  const originalName  = req.file.originalname || 'recording.m4a';
  const mimeType      = req.file.mimetype     || 'audio/m4a';

  try {
    // Build FormData for OpenAI Whisper
    const FormData = (await import('form-data')).default;
    const form = new FormData();
    form.append('file',     audioBuffer, { filename: originalName, contentType: mimeType });
    form.append('model',    'whisper-1');
    form.append('language', whisperLang);

    const response = await fetch(OPENAI_STT_URL, {
      method:  'POST',
      headers: {
        'Authorization': `Bearer ${OPENAI_KEY}`,
        ...form.getHeaders(),
      },
      body: form as any,
    });

    if (!response.ok) {
      const err = await response.text().catch(() => response.statusText);
      throw new Error(`Whisper error ${response.status}: ${err}`);
    }

    const data       = await response.json() as any;
    const transcript = (data.text ?? '').trim();

    res.json({ success: true, transcript });

  } catch (e: any) {
    console.error('[STT]', e?.message);
    res.status(500).json({ error: e?.message || 'Transcription failed' });
  }
});

export default router;