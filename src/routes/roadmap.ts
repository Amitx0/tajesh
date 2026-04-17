/**
 * src/routes/roadmap.ts
 *
 * POST /api/roadmap/generate
 * Body: { goal, userClass?, lang? }
 * → Groq llama-3.3-70b se career roadmap generate karo
 * → Fallback: OpenAI GPT-4o-mini
 */

import { Router, Request, Response } from 'express';

const router = Router();

const GROQ_API   = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_KEY   = process.env.GROQ_API_KEY ?? '';
const GROQ_MODEL = 'llama-3.3-70b-versatile';

const OPENAI_API   = 'https://api.openai.com/v1/chat/completions';
const OPENAI_KEY   = process.env.OPENAI_API_KEY ?? '';
const OPENAI_MODEL = 'gpt-4o-mini';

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

// ── API callers ───────────────────────────────────────────────────────────────
async function callGroq(systemPrompt: string, userPrompt: string): Promise<string> {
  if (!GROQ_KEY) return callOpenAI(systemPrompt, userPrompt);

  const res = await fetch(GROQ_API, {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${GROQ_KEY}`,
    },
    body: JSON.stringify({
      model:       GROQ_MODEL,
      max_tokens:  3000,
      temperature: 0.7,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: userPrompt   },
      ],
    }),
  });

  if (!res.ok) {
    console.warn(`[Groq] ${res.status} — falling back to OpenAI`);
    return callOpenAI(systemPrompt, userPrompt);
  }

  const data = await res.json() as any;
  return data.choices?.[0]?.message?.content?.trim() || '';
}

async function callOpenAI(systemPrompt: string, userPrompt: string): Promise<string> {
  if (!OPENAI_KEY) throw new Error('OPENAI_API_KEY not set in .env');

  const res = await fetch(OPENAI_API, {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${OPENAI_KEY}`,
    },
    body: JSON.stringify({
      model:       OPENAI_MODEL,
      max_tokens:  3000,
      temperature: 0.7,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: userPrompt   },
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
// POST /api/roadmap/generate
// ─────────────────────────────────────────────────────────────────────────────
router.post('/generate', async (req: Request, res: Response): Promise<void> => {
  const { goal, userClass, lang = 'en' } = req.body;

  if (!goal) {
    res.status(400).json({ error: 'goal required hai' });
    return;
  }

  const langInstructions: Record<string, string> = {
    hi: 'Answer in Hindi/Hinglish. All text MUST be in Hindi.',
    or: 'Answer in Odia language. All text MUST be in Odia.',
    en: 'Answer in clear simple English.',
  };
  const langRule = langInstructions[lang] ?? langInstructions['en'];

  const systemPrompt = `${langRule}

You are a career counselor for Indian students. Create a detailed, practical roadmap.

STRICT JSON RULES:
- Return ONLY a valid JSON object, nothing else
- No markdown, no explanation outside JSON
- Object structure MUST be exactly:
{
  "goal": "Career/exam name",
  "overview": "2-3 sentence overview",
  "timeline": "e.g. 2-3 years",
  "sections": [
    {
      "icon": "single emoji",
      "title": "Section title",
      "content": ["point 1", "point 2", "point 3"]
    }
  ]
}
- sections array: 6-8 sections
- Each section content: 3-5 bullet points as plain strings
- Use practical, actionable language for Indian students
- content strings: plain text, NO bullet characters`;

  const userPrompt = `Create a complete career roadmap for: ${goal}
${userClass ? `Student is in: Class ${userClass}` : ''}
Return ONLY the JSON object:`;

  try {
    const raw    = await callGroq(systemPrompt, userPrompt);
    const parsed = JSON.parse(extractJSON(raw));

    if (!parsed.goal || !Array.isArray(parsed.sections)) {
      throw new Error('Invalid roadmap structure from AI');
    }

    const roadmap = {
      goal:     String(parsed.goal     || goal),
      overview: String(parsed.overview || ''),
      timeline: String(parsed.timeline || ''),
      sections: (parsed.sections as any[])
        .map(s => ({
          icon:    String(s.icon    || '📌'),
          title:   String(s.title   || ''),
          content: Array.isArray(s.content)
            ? s.content.map(String).filter(Boolean)
            : [],
        }))
        .filter(s => s.title.length > 0),
    };

    res.json({ success: true, roadmap });
  } catch (e: any) {
    console.error('[RoadmapGenerate]', e?.message);
    res.status(500).json({ error: e?.message || 'Roadmap generate nahi ho paya' });
  }
});

export default router;