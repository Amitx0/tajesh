/**
 * src/routes/guru.ts
 *
 * POST /api/guru/steps   → Step-by-step solution (OpenAI GPT-4o)
 * POST /api/guru/reply   → Quick reply (OpenAI GPT-4o)
 * POST /api/guru/chat    → Chatbot (OpenAI GPT-4o-mini, multi-turn)
 */

import { Router, Request, Response } from 'express';

const router = Router();

const OPENAI_API = 'https://api.openai.com/v1/chat/completions';
const OPENAI_KEY = process.env.OPENAI_API_KEY ?? '';

// ── JSON extractor ────────────────────────────────────────────────────────────
function extractJSON(raw: string): string {
  let clean = raw.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
  const arrStart = clean.indexOf('[');
  const arrEnd   = clean.lastIndexOf(']');
  const objStart = clean.indexOf('{');
  const objEnd   = clean.lastIndexOf('}');
  if (arrStart !== -1 && arrEnd !== -1 && (objStart === -1 || arrStart < objStart)) {
    return clean.slice(arrStart, arrEnd + 1);
  }
  if (objStart !== -1 && objEnd !== -1) return clean.slice(objStart, objEnd + 1);
  return clean;
}

// ── OpenAI caller ─────────────────────────────────────────────────────────────
async function callOpenAI(
  systemPrompt: string,
  messages: Array<{ role: string; content: string }>,
  model = 'gpt-4o-mini',
  maxTokens = 2000,
): Promise<string> {
  if (!OPENAI_KEY) throw new Error('OPENAI_API_KEY not set in .env');

  const res = await fetch(OPENAI_API, {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${OPENAI_KEY}`,
    },
    body: JSON.stringify({
      model,
      max_tokens:  maxTokens,
      temperature: 0.7,
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages,
      ],
    }),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    throw new Error(`OpenAI error ${res.status}: ${err}`);
  }

  const data = await res.json() as any;
  return data.choices?.[0]?.message?.content?.trim() || '';
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/guru/steps
// Body: { question, cls, board, lang }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/steps', async (req: Request, res: Response): Promise<void> => {
  const { question, cls = '10th', board = 'CBSE', lang = 'en' } = req.body;

  if (!question) {
    res.status(400).json({ error: 'question required hai' });
    return;
  }

  const personas: Record<string, string> = {
    en: 'You are GuruAI, a friendly Indian teacher who explains clearly in simple English.',
    hi: 'You are GuruAI, a friendly Indian teacher. Aap Hindi/Hinglish mein samjhate hain.',
    or: 'You are GuruAI, a friendly Indian teacher. Aapana explanation Odia bhasare deba.',
  };
  const langInstructions: Record<string, string> = {
    hi: 'Answer in Hindi/Hinglish.',
    or: 'Answer in Odia language.',
    en: 'Answer in clear simple English.',
  };

  const systemPrompt = `${langInstructions[lang] ?? langInstructions['en']}

${personas[lang] ?? personas['en']}

You break problems into clear numbered steps. Return ONLY a valid JSON array of steps.

Each step object must have:
- "label": short step title
- "content": actual working/explanation (1-3 lines)
- "detail": deeper explanation (2-3 sentences)
- "tip": short motivational memory tip (1 line with emoji)

RULES:
- 4 to 6 steps maximum
- Last step label MUST start with "✅"
- Write formulas in plain text (no LaTeX)
- Return ONLY the JSON array, no other text`;

  try {
    const raw    = await callOpenAI(systemPrompt, [{ role: 'user', content: `Question: ${question}\nClass: ${cls}\nBoard: ${board}\n\nGenerate step-by-step solution as JSON array:` }], 'gpt-4o', 2000);
    const parsed = JSON.parse(extractJSON(raw));

    if (!Array.isArray(parsed)) throw new Error('Not an array');

    const steps = parsed
      .map((s: any) => ({
        label:   String(s.label   || ''),
        content: String(s.content || ''),
        detail:  String(s.detail  || ''),
        tip:     String(s.tip     || ''),
      }))
      .filter((s: any) => s.label.length > 0);

    res.json({ success: true, steps });
  } catch (e: any) {
    console.error('[GuruSteps]', e?.message);
    res.status(500).json({ error: e?.message || 'Solution generate nahi ho paya' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/guru/reply
// Body: { message, context, lang }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/reply', async (req: Request, res: Response): Promise<void> => {
  const { message, context = '', lang = 'en' } = req.body;

  if (!message) {
    res.status(400).json({ error: 'message required hai' });
    return;
  }

  const personas: Record<string, string> = {
    en: 'You are GuruAI, a friendly helpful Indian teacher. Reply in 2-3 sentences in English.',
    hi: 'Aap GuruAI hain. 2-3 sentences mein Hindi/Hinglish mein jawab do.',
    or: 'Aapana GuruAI. Odia bhasare 2-3 sentence re uttara deba.',
  };
  const langInstructions: Record<string, string> = {
    hi: 'Answer in Hindi/Hinglish.',
    or: 'Answer in Odia language.',
    en: 'Answer in clear simple English.',
  };

  const systemPrompt = `${langInstructions[lang] ?? langInstructions['en']}\n\n${personas[lang] ?? personas['en']}`;

  try {
    const reply = await callOpenAI(
      systemPrompt,
      [{ role: 'user', content: `Student context: ${context}\nStudent message: ${message}` }],
      'gpt-4o-mini',
      500,
    );

    res.json({ success: true, reply });
  } catch (e: any) {
    console.error('[GuruReply]', e?.message);
    res.status(500).json({ error: e?.message || 'Reply generate nahi ho paya' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/guru/chat
// Body: { messages: [{role, content}], systemContext?, lang? }
// Multi-turn chatbot endpoint
// ─────────────────────────────────────────────────────────────────────────────
router.post('/chat', async (req: Request, res: Response): Promise<void> => {
  const { messages, systemContext = '', lang = 'en' } = req.body;

  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: 'messages array required hai' });
    return;
  }

  const langInstructions: Record<string, string> = {
    hi: 'Respond in Hindi/Hinglish. Keep answers clear and concise.',
    or: 'Respond in Odia language.',
    en: 'Respond in clear simple English.',
  };

  const systemPrompt = `${langInstructions[lang] ?? langInstructions['en']}

You are NoteXam AI, a friendly and helpful study assistant for Indian students.
${systemContext}

Rules:
- Keep answers concise but complete
- Use simple language appropriate for school/college students
- Add relevant emojis to make responses engaging
- For math/science: explain step by step
- Always be encouraging and supportive`;

  try {
    // Validate message format
    const validMessages = messages
      .filter((m: any) => m.role && m.content)
      .map((m: any) => ({ role: String(m.role), content: String(m.content) }));

    const reply = await callOpenAI(systemPrompt, validMessages, 'gpt-4o-mini', 1000);

    res.json({ success: true, reply });
  } catch (e: any) {
    console.error('[GuruChat]', e?.message);
    res.status(500).json({ error: e?.message || 'Chat response generate nahi ho paya' });
  }
});

export default router;