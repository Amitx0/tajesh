/**
 * src/routes/exam.ts
 *
 * POST /api/exam/generate   → OpenAI GPT-4o-mini se MCQ questions generate karo
 * POST /api/exam/save-result → Supabase mein exam result save karo
 * GET  /api/exam/results/:uid → User ke recent results fetch karo
 * GET  /api/exam/questions   → Supabase DB se questions fetch karo (board/class/subject)
 */

import { Router, Request, Response } from 'express';
import { createClient } from '@supabase/supabase-js';

const router = Router();

// ── Supabase admin client (service role) ──────────────────────────────────────
const supabase = createClient(
  process.env.SUPABASE_URL ?? '',
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
);

const OPENAI_API   = 'https://api.openai.com/v1/chat/completions';
const OPENAI_KEY   = process.env.OPENAI_API_KEY ?? '';
const OPENAI_MODEL = 'gpt-4o-mini';

// ── Helper: JSON extractor ────────────────────────────────────────────────────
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

// ── Helper: OpenAI call ───────────────────────────────────────────────────────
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
      max_tokens:  2500,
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
// POST /api/exam/generate
// Body: { subject, topic, difficulty, count, class, board, lang }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/generate', async (req: Request, res: Response): Promise<void> => {
  const {
    subject,
    topic,
    difficulty = 'Medium',
    count = 10,
    class: cls = '10th',
    board = 'CBSE',
    lang = 'en',
  } = req.body;

  if (!subject || !topic) {
    res.status(400).json({ error: 'subject aur topic required hain' });
    return;
  }

  const langInstructions: Record<string, string> = {
    hi: 'Answer in Hindi/Hinglish. Questions and explanations MUST be in Hindi.',
    or: 'Answer in Odia language. Questions and explanations MUST be in Odia.',
    en: 'Answer in clear simple English.',
  };
  const langRule = langInstructions[lang] ?? langInstructions['en'];

  const systemPrompt = `${langRule}

You are an expert Indian school teacher creating MCQ exam questions.

STRICT JSON RULES:
- Return ONLY a valid JSON array, nothing else
- No markdown, no explanation text outside JSON
- Array must have exactly ${count} question objects
- Each object: {"question":"...","options":["A text","B text","C text","D text"],"correct":0,"explanation":"..."}
- "correct" is the 0-based index (0=A, 1=B, 2=C, 3=D)
- options array must have EXACTLY 4 strings
- For formulas/equations, write them in plain text (no LaTeX)`;

  const userPrompt = `Create ${count} multiple choice questions.
Subject: ${subject}
Topic: ${topic}
Difficulty: ${difficulty}
Class: ${cls}
Board: ${board}

Return ONLY the JSON array:`;

  try {
    const raw    = await callOpenAI(systemPrompt, userPrompt);
    const parsed = JSON.parse(extractJSON(raw));

    if (!Array.isArray(parsed)) throw new Error('Not an array');

    const questions = parsed
      .map((q: any) => ({
        question:    String(q.question    || ''),
        options:     Array.isArray(q.options) ? q.options.map(String).slice(0, 4) : ['', '', '', ''],
        correct:     Math.max(0, Math.min(3, Number(q.correct) || 0)),
        explanation: String(q.explanation || ''),
      }))
      .filter((q: any) => q.question.length > 0);

    res.json({ success: true, questions });
  } catch (e: any) {
    console.error('[ExamGenerate]', e?.message);
    res.status(500).json({ error: e?.message || 'Failed to generate questions' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/exam/questions?boardId=cbse_10th&subject=Physics&topic=Newton&limit=20
// Supabase DB se questions fetch karo
// ─────────────────────────────────────────────────────────────────────────────
router.get('/questions', async (req: Request, res: Response): Promise<void> => {
  const { boardId, subject, topic, limit = '20' } = req.query as Record<string, string>;

  if (!boardId) {
    res.status(400).json({ error: 'boardId required (e.g. cbse_10th)' });
    return;
  }

  try {
    let query = supabase
      .from(boardId)
      .select('id, subject, topic, question, option_a, option_b, option_c, option_d, correct_answer')
      .limit(parseInt(limit, 10));

    if (subject) query = query.ilike('subject', `%${subject}%`);
    if (topic)   query = query.ilike('topic',   `%${topic}%`);

    const { data, error } = await query;

    if (error) throw error;

    // Normalize to frontend format
    const questions = (data ?? []).map((row: any) => ({
      id:       row.id,
      question: row.question,
      options:  [row.option_a, row.option_b, row.option_c, row.option_d],
      ans:      ['A','B','C','D'].indexOf((row.correct_answer ?? 'A').toUpperCase()),
      subject:  row.subject,
      topic:    row.topic,
    }));

    res.json({ success: true, questions, total: questions.length });
  } catch (e: any) {
    console.error('[ExamQuestions]', e?.message);
    res.status(500).json({ error: e?.message || 'Failed to fetch questions' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/exam/save-result
// Body: { uid, questions, answers, label, timeTaken, subject, topic, boardId, class }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/save-result', async (req: Request, res: Response): Promise<void> => {
  const {
    uid, questions, answers, label,
    timeTaken, subject, topic, boardId, class: cls,
  } = req.body;

  if (!uid || !questions || !answers) {
    res.status(400).json({ error: 'uid, questions, answers required' });
    return;
  }

  const correct   = answers.filter((a: number, i: number) => a === questions[i]?.ans || a === questions[i]?.correct).length;
  const wrong     = answers.filter((a: number, i: number) => a !== -1 && a !== (questions[i]?.ans ?? questions[i]?.correct)).length;
  const skipped   = answers.filter((a: number) => a === -1).length;
  const score     = Math.round((correct / questions.length) * 100);

  const calcGrade = (s: number) => {
    if (s >= 90) return 'A+';
    if (s >= 80) return 'A';
    if (s >= 70) return 'B+';
    if (s >= 60) return 'B';
    if (s >= 50) return 'C';
    return 'D';
  };

  try {
    const { data, error } = await supabase
      .from('exam_results')
      .insert({
        user_id:    uid,
        subject:    subject  ?? label ?? '',
        topic:      topic    ?? '',
        difficulty: 'Medium',
        score:      correct,
        total:      questions.length,
        percentage: score,
        source:     'db',
        board_id:   boardId  ?? '',
        class:      cls      ?? '',
        created_at: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (error) throw error;

    // Increment user's exam count
    await supabase.rpc('increment_exams', { user_id: uid }).catch(() => {});

    res.json({
      success: true,
      result: {
        id:        String(data?.id ?? ''),
        label:     label ?? subject ?? '',
        score,
        correct,
        wrong,
        skipped,
        total:     questions.length,
        timeTaken: timeTaken ?? 0,
        grade:     calcGrade(score),
        createdAt: new Date().toISOString(),
      },
    });
  } catch (e: any) {
    console.error('[SaveResult]', e?.message);
    res.status(500).json({ error: e?.message || 'Failed to save result' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/exam/results/:uid?count=10
// ─────────────────────────────────────────────────────────────────────────────
router.get('/results/:uid', async (req: Request, res: Response): Promise<void> => {
  const { uid }      = req.params;
  const count        = parseInt(req.query['count'] as string || '10', 10);

  try {
    const { data, error } = await supabase
      .from('exam_results')
      .select('*')
      .eq('user_id', uid)
      .order('created_at', { ascending: false })
      .limit(count);

    if (error) throw error;

    const calcGrade = (s: number) => {
      if (s >= 90) return 'A+';
      if (s >= 80) return 'A';
      if (s >= 70) return 'B+';
      if (s >= 60) return 'B';
      if (s >= 50) return 'C';
      return 'D';
    };

    const results = (data ?? []).map((row: any) => ({
      id:        String(row.id),
      label:     row.subject ?? '',
      score:     row.percentage ?? 0,
      correct:   row.score ?? 0,
      wrong:     (row.total ?? 0) - (row.score ?? 0),
      skipped:   0,
      total:     row.total ?? 0,
      timeTaken: 0,
      grade:     calcGrade(row.percentage ?? 0),
      createdAt: row.created_at,
    }));

    res.json({ success: true, results });
  } catch (e: any) {
    console.error('[GetResults]', e?.message);
    res.status(500).json({ error: e?.message || 'Failed to fetch results' });
  }
});

export default router;