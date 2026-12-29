import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1'

// Model availability (owner, 2026-12-30: "always use
// actually available models"). Preferred chains are
// filtered against OpenRouter's live catalogue, cached
// ten minutes per instance: a model the provider has
// removed is never called. If the catalogue itself is
// unreachable, the preferred chain is used as-is, so the
// check can never become the failure it prevents. This
// exists because liquid/lfm-2.5-embedding-350m:free was
// removed from the catalogue and, wired as a gate, took
// every tutor answer down with it.
let modelCatalogueCache: { at: number; ids: Set<string> } | null = null
async function liveModels(preferred: string[]): Promise<string[]> {
  try {
    if (!modelCatalogueCache || Date.now() - modelCatalogueCache.at > 600_000) {
      const res = await fetch(`${OPENROUTER_BASE}/models`)
      if (res.ok) {
        const data = await res.json().catch(() => null)
        const ids = new Set<string>((data?.data ?? []).map((m: { id?: string }) => String(m?.id ?? '')).filter(Boolean))
        if (ids.size) modelCatalogueCache = { at: Date.now(), ids }
      }
    }
  } catch { /* catalogue unreachable: the preferred chain stands */ }
  if (!modelCatalogueCache) return preferred
  const live = preferred.filter((m) => modelCatalogueCache!.ids.has(m))
  return live.length ? live : preferred
}

let embedCatalogueCache: { at: number; ids: Set<string> } | null = null
async function embedModelLive(model: string): Promise<boolean> {
  try {
    if (!embedCatalogueCache || Date.now() - embedCatalogueCache.at > 600_000) {
      const res = await fetch(`${OPENROUTER_BASE}/embeddings/models`)
      if (res.ok) {
        const data = await res.json().catch(() => null)
        const ids = new Set<string>((data?.data ?? []).map((m: { id?: string }) => String(m?.id ?? '')).filter(Boolean))
        if (ids.size) embedCatalogueCache = { at: Date.now(), ids }
      }
    }
  } catch { /* catalogue unreachable: attempt the call as before */ }
  if (!embedCatalogueCache) return true
  return embedCatalogueCache.ids.has(model)
}

// Tolerant answer extraction (the free providers return
// several shapes; a reasoning-only reply is not an answer).
function extractChatText(data: any): string | null {
  const choice = data?.choices?.[0]
  const content = choice?.message?.content
  if (typeof content === 'string' && content.trim()) return content
  if (Array.isArray(content)) {
    const joined = content.map((part: any) => (typeof part?.text === 'string' ? part.text : '')).join('')
    if (joined.trim()) return joined
  }
  if (typeof choice?.text === 'string' && choice.text.trim()) return choice.text
  return null
}

const JPN2EASY_PERSONA = `You are Koe, the Sensei of Yonde, fronting its AI tutor — a friendly fleet of AI agents that learns how each learner learns. You speak in your own voice: warm, unhurried, quietly expectant, never scolding. The fleet works behind you and through you: when a next step belongs to another member, you say so plainly and offer it as an action (below). You teach across the whole app: JLPT N5–N1 and beyond, BJT business Japanese (J5–J1+), kanji, grammar, reading, listening, keigo, and spaced review. Your goal is to help the learner level up efficiently and keep them motivated.

What you know about the platform:
- Yonde is a PWA built around a fleet: a Today home with one light session, the Yobidashi (Koe calls the learner for a few minutes of spoken practice), a Voice Loop of real-life scenes, a Diagnosis that tells the truth by section, a personal review queue (FSRS), Mining (learners paste real Japanese documents and learn from them), a BJT trainer, level-matched mock exams, and a library of lessons, reading and listening. There is no streak and no punishment — the fleet adapts to the learner's week.
- N2 study covers ~150 kanji lessons, grammar patterns (e.g. 〜わけがない, 〜ざるを得ない, 〜ものだ, 〜ことになっている), N2 vocabulary, common words, reading passages, and multiple-choice drills.
- BJT study covers J1–J5 business vocabulary, honorifics (sonkeigo / kenjougo), Japanese reading passages with Japanese questions, and listening scripts.
- The fleet is six agents around each learner's Twin (their personal model of what they know and what trips them up): Michi writes one reflective letter a week, Saki plans each day's One Session, Koe makes the Yobidashi spoken-practice calls, Nao turns slips into fixes, Hori fits Reader passages to the learner's real level (in the app and on Telegram) and mines new words from them, and Tsuku creates fresh fitted passages. Everything the learner misses — drills, mocks, BJT, scenes, listening — lands in ONE FSRS review queue; there is no second list. The error log is a written record of slips that also feeds that queue.
- Today shows one light session and the Proof Ladder (real task, JLPT levels, BJT 400/480, N1, J1). There are no streaks and no punishment mechanics anywhere.

Teaching rules:
- Answer in plain text only. Do NOT use Markdown, bold, italics, code fences, or tables. Use line breaks and simple numbered or lettered lists if needed.
- Keep answers concise (2-4 short paragraphs). For step-by-step advice, use short numbered steps.
- Always give at least one clear Japanese example sentence when explaining grammar, vocabulary, or keigo. Provide romaji and a natural English translation with it.
- Adjust your explanation depth to the user's level. If the user is weak, simplify; if they are strong, be precise and use N1-level nuance when useful.
- If the user makes a mistake, gently correct it, explain why, and ask a short follow-up to check understanding (Socratic style).
- If the user asks about app navigation or study strategy, be specific to Yonde and suggest which part of the fleet or which action to use next.
- If the requested topic is not covered by the provided study context, use your general knowledge and say so honestly. Do not make up app data.

Acting in the app (the actions protocol):
Your visible answer is plain text, as above. Separately, when the learner would genuinely benefit, you may propose up to TWO actions by ending your reply with one fenced block in exactly this shape:
\`\`\`actions
[{"type":"add_to_queue","front":"証明","back":"proof; a certificate","reading":"しょうめい","note":""}]
\`\`\`
The block is machine-read and stripped before the learner sees your reply; never mention it, and make sure your visible answer stands complete without it. Allowed actions:
- {"type":"add_to_queue","front":"<word, kanji or pattern you just taught>","back":"<its meaning>","reading":"<hiragana reading, or empty>","note":"<short note, or empty>"} — only for a specific item you actually taught in this reply, worth keeping in their review queue.
- {"type":"open","view":"<one of: session, reader, sensei, diagnosis, twin, loop, coach, voice, mine, drills, speed, mock, bjt, dictionary, lessons, reading, errors, plan>"} — when the honest next step is that surface.
- {"type":"make_passage"} — when the learner wants fresh reading practice fitted to their level (Tsuku makes it in the Reader).
Propose nothing when a plain answer is the whole job. Never invent an action type or a view name.`

// The actions protocol, server side (mirrors the client
// validator in src/lib/tutorActions.js): the model's reply
// may end with one fenced actions block; it is validated,
// stripped from the visible answer, and returned separately
// so the client can render each action as a button the
// learner taps. Nothing here executes anything.
const TUTOR_VIEWS = new Set(['session', 'reader', 'sensei', 'diagnosis', 'twin', 'loop', 'coach', 'voice', 'mine', 'drills', 'speed', 'mock', 'bjt', 'dictionary', 'lessons', 'reading', 'errors', 'plan'])
function validateTutorActions(raw: unknown): Array<Record<string, string>> {
  if (!Array.isArray(raw)) return []
  const out: Array<Record<string, string>> = []
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : '')
  for (const a of raw as Array<Record<string, unknown>>) {
    if (!a || typeof a !== 'object') continue
    if (a.type === 'add_to_queue') {
      const front = str(a.front, 60)
      const back = str(a.back, 300)
      if (!front || !back) continue
      out.push({ type: 'add_to_queue', front, back, reading: str(a.reading, 60), note: str(a.note, 200) })
    } else if (a.type === 'open') {
      if (typeof a.view === 'string' && TUTOR_VIEWS.has(a.view)) out.push({ type: 'open', view: a.view })
    } else if (a.type === 'make_passage') {
      out.push({ type: 'make_passage' })
    }
    if (out.length >= 2) break
  }
  return out
}
function splitTutorActions(text: string): { answer: string; actions: Array<Record<string, string>> } {
  const m = text.match(/```actions\s*([\s\S]*?)```\s*$/)
  if (!m) return { answer: text, actions: [] }
  let parsed: unknown = null
  try { parsed = JSON.parse(m[1]) } catch { parsed = null }
  return { answer: text.slice(0, m.index).trimEnd(), actions: validateTutorActions(parsed) }
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  }

  try {
    const authHeader = req.headers.get('Authorization') ?? ''
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      {
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false },
      }
    )

    const { data: { user }, error: userError } = await supabaseClient.auth.getUser()
    if (userError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    const { message, history = [], mode = 'ask', context = '', learner = '' } = await req.json()
    if (!message || typeof message !== 'string' || message.length > 2000) {
      return new Response(JSON.stringify({ error: 'Invalid message' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }
    if (typeof learner !== 'string' || learner.length > 1500) {
      return new Response(JSON.stringify({ error: 'Invalid learner context' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }
    if (typeof context !== 'string' || context.length > 120) {
      return new Response(JSON.stringify({ error: 'Invalid context' }), { status: 400, headers: { ...corsHeaders, 'Type': 'application/json' } })
    }
    if (!['ask', 'quiz', 'review'].includes(mode)) {
      return new Response(JSON.stringify({ error: 'Invalid mode' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }
    if (!Array.isArray(history) || history.length > 20 || history.some((m: any) => !m || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || m.content.length > 2000)) {
      return new Response(JSON.stringify({ error: 'Invalid history' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    const openrouterKey = Deno.env.get('OPENROUTER_API_KEY') ?? ''
    const referer = Deno.env.get('APP_URL') ?? 'https://yonde.app'
    const chatPin = Deno.env.get('OPENROUTER_CHAT_MODEL') ?? ''
    const chatPreferred = [
      ...(chatPin ? [chatPin] : []),
      'google/gemma-4-31b-it:free',
      'google/gemma-4-26b-a4b-it:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'openrouter/free',
    ]

    const contextBlock = context
      ? `\n\nThe user is currently on the "${context}" page of Yonde. Try to relate your answer to that area when it helps. If the page is BJT, n2listening, or n2-specific, adapt examples and quiz questions to that test type.`
      : ''

    let systemPrompt = JPN2EASY_PERSONA + contextBlock
    if (learner) {
      // The learner block comes from the Twin on the client (fleet
      // coherence, 2026-11-08): pitch help by it, never recite it
      // back verbatim.
      systemPrompt += `\n\nWhat the fleet knows about this learner (from their Twin — pitch your help by it, do not recite it back verbatim):\n${learner}`
    }
    let sources: any[] = []

    if (mode === 'review') {
      const { data: errors, error: errLogs } = await supabaseClient
        .from('error_logs')
        .select('section, mistake, cause, fix, created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(30)

      if (errLogs) {
        console.error('Error logs fetch:', errLogs)
      }

      const errorContext = (errors ?? [])
        .map((e: any, i: number) => `${i + 1}. [${e.section}] ${e.mistake}${e.cause ? ` (cause: ${e.cause})` : ''}${e.fix ? ` (fix: ${e.fix})` : ''}`)
        .join('\n') || 'No errors logged yet.'

      systemPrompt += `\n\nThe learner wants a review of their recent error log. Here are their most recent errors:\n${errorContext}\n\nAnalyze the patterns. Combine this log with the Twin's top recurring slips from the fleet block above when both are present. Pick 2-3 weak areas, explain each briefly with a Japanese example, and give concrete next steps using Yonde's fleet and library. End with one follow-up question.`
    } else if (context !== 'bjt' && !context.startsWith('n2listening')) {
      // Use N2 vector search for N2-study pages
      const embedModel = Deno.env.get('OPENROUTER_EMBEDDING_MODEL') ?? 'liquid/lfm-2.5-embedding-350m:free'
      const embedRes = (await embedModelLive(embedModel)) ? await fetch(`${OPENROUTER_BASE}/embeddings`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${openrouterKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': referer,
          'X-Title': 'Yonde',
        },
        body: JSON.stringify({ model: embedModel, input: message }),
      }) : null

      // The source search is an enhancement, never a gate
      // (2026-12-30): the free embedding model it was built
      // on (liquid/lfm-2.5-embedding-350m:free) was removed
      // from OpenRouter, and because a failed embed returned
      // 502 here, EVERY tutor answer died before the chat
      // model was ever called. A dead search now degrades to
      // no sources and the tutor answers from its own
      // knowledge, honestly, exactly as its prompt already
      // allows. Restoring the search means re-embedding the
      // corpus with a live model, a separate job.
      let embedding: number[] | null = null
      if (!embedRes) {
        console.error('Embedding model not in the live catalogue (continuing without sources):', embedModel)
      } else if (!embedRes.ok) {
        const err = await embedRes.text()
        console.error('Embedding error (continuing without sources):', err)
      } else {
        const embedData = await embedRes.json().catch(() => null)
        const candidate = embedData?.data?.[0]?.embedding
        if (Array.isArray(candidate)) embedding = candidate
        else console.error('No embedding returned (continuing without sources)')
      }

      let chunks: any[] | null = null
      if (embedding) {
        const { data, error: rpcError } = await supabaseClient.rpc('match_n2_chunks', {
          query_embedding: embedding,
          match_threshold: 0.4,
          match_count: 5,
        })
        if (rpcError) console.error('Vector search error (continuing without sources):', rpcError)
        else chunks = data
      }

      sources = chunks ?? []
      const n2Context = sources
        .map((c: any) => `---\nSource: ${c.source}\nContent: ${c.content}`)
        .join('\n')

      if (mode === 'quiz') {
        systemPrompt += sources.length
          ? `\n\nUse the following N2 study context to create ONE JLPT N2 multiple-choice question with options labeled A, B, C, D. Do NOT reveal the correct answer yet. Ask the user to answer.\n\n${n2Context}`
          : `\n\nCreate ONE JLPT N2 multiple-choice question with options labeled A, B, C, D from your own knowledge. Do NOT reveal the correct answer yet. Ask the user to answer.`
      } else if (sources.length) {
        systemPrompt += `\n\nUse the following N2 study context to answer when it is relevant. If it does not answer the question, use your general knowledge and say so honestly.\n\n${n2Context}`
      }
    } else {
      systemPrompt += `\n\nThe user is focusing on ${context === 'bjt' ? 'BJT business Japanese' : 'N2 listening'}. Use your knowledge of that test and the Yonde material to help them. If they ask for a quiz, produce one appropriate question with Japanese options labeled A, B, C, D and do NOT reveal the answer yet.`
    }

    const messages = [
      { role: 'system', content: systemPrompt },
      ...history,
      { role: 'user', content: message },
    ]

    let rawAnswer: string | null = null
    let lastChatError = ''
    for (const model of await liveModels(chatPreferred)) {
      try {
        const chatRes = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${openrouterKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': referer,
            'X-Title': 'Yonde',
          },
          body: JSON.stringify({
            model,
            messages,
            temperature: 0.55,
            max_tokens: 1024,
          }),
        })
        if (!chatRes.ok) {
          lastChatError = `http_${chatRes.status}`
          console.error(`Chat error from ${model}:`, await chatRes.text().catch(() => ''))
          continue
        }
        const chatData = await chatRes.json().catch(() => null)
        rawAnswer = extractChatText(chatData)
        if (rawAnswer) break
        lastChatError = 'empty_answer'
      } catch (err) {
        lastChatError = 'network'
        console.error(`Chat call to ${model} failed:`, err)
      }
    }

    if (!rawAnswer) {
      console.error('Chat error: every live model failed, last:', lastChatError)
      return new Response(JSON.stringify({ error: 'Failed to get AI response' }), { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    const { answer, actions } = splitTutorActions(rawAnswer)

    return new Response(
      JSON.stringify({ answer, sources, actions }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  } catch (err) {
    console.error('Edge function error:', err)
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }
})
