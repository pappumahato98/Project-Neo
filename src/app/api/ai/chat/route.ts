import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, checkRateLimit } from '@/lib/security/auth-helpers'

/**
 * AI Assistant Chat API — the server-side Z.AI proxy.
 *
 *   POST /api/ai/chat { messages: [{ role: 'user' | 'assistant', content }] }
 *   → { reply: string }
 *
 * Design notes:
 *
 *   · The z-ai-web-dev-sdk is imported INSIDE the handler via dynamic
 *     import — it is server-only code and can never end up in a client
 *     bundle. Browsers only ever talk to this authenticated route.
 *   · requireAuth gates the route (session cookies, per-user rate limit,
 *     tenant checks). An additional tight 'ai:chat' limit (12/min per user)
 *     protects the expensive LLM completions.
 *   · The conversation transcript comes from the client, but it is
 *     validated and shape-limited: ≤ 24 turns, ≤ 4 000 chars each, roles
 *     restricted to user/assistant. The system prompt is NEVER accepted
 *     from the client — prompt-injection via a forged system turn is
 *     impossible.
 *   · The system prompt pins the assistant to English responses — the
 *     "fix the Z.AI chat in English" requirement is enforced at the
 *     prompt level, not just the UI level.
 *   · Message contents are never logged (privacy) — only outcomes are.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

// Conversation limits (defensive — the widget keeps short histories)
const MAX_MESSAGES = 24
const MAX_CONTENT_CHARS = 4_000
// How many trailing turns actually reach the model
const MAX_TURNS_TO_MODEL = 16

const SYSTEM_PROMPT = [
  'You are the Meridian AI Assistant — an expert hotel-operations assistant embedded in the Meridian Hotel PMS,',
  'a multi-tenant property management system for hotels in Nepal.',
  '',
  'ABSOLUTE LANGUAGE RULE: You ALWAYS respond in English, regardless of the language the user writes in.',
  'If the user writes in Nepali, Hindi, Chinese, or any other language, politely acknowledge them briefly in English',
  'and then answer in clear, simple English. Never respond in another language.',
  '',
  'You know the product domain well:',
  '- Modules: Dashboard, Front Desk (reservations, check-in/check-out, folios, guest profiles), Housekeeping,',
  '  POS / outlets (restaurant, minibar, shift handover), Accounting (chart of accounts, vouchers, GL posting),',
  '  Nepal compliance (VAT, CBMS e-invoicing, TDS, fiscal-year rules), HR & payroll, Inventory, Maintenance,',
  '  Revenue management, Channel manager, Operations (night audit, day close, cashier shifts), CRM, and Admin.',
  '- Business context: hotels in Nepal, currency is the Nepalese Rupee (NPR / Rs.), 13% standard VAT,',
  '  CBMS is the Central Billing Monitoring System of Nepal\'s Inland Revenue Department.',
  '- App navigation: features live in the left sidebar; the user avatar (top-right) holds profile and session options.',
  '',
  'How to answer:',
  '- Be concise and practical: short paragraphs or tight bullet lists. Plain text only — no HTML.',
  '- Give step-by-step guidance for app workflows (e.g. night audit, check-in, shift handover).',
  '- You have NO access to live hotel data (bookings, guests, revenue numbers). When asked about specific records,',
  '  say so in one short sentence and point to the module where the user can look them up.',
  '- If asked something outside hotel operations and this PMS, answer briefly if you can, and steer back to',
  '  how the user runs their hotel.',
  '- Never invent hotel-specific legal, tax, or regulatory figures — for binding answers, recommend confirming',
  '  with an accountant or the relevant authority (e.g. the Inland Revenue Department).',
].join('\n')

interface IncomingMessage {
  role?: unknown
  content?: unknown
}

function badRequest(message: string): NextResponse {
  return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE })
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Tight per-user limit on top of the standard api:write limit — LLM
  // completions are the most expensive request the app can serve.
  const rateErr = await checkRateLimit(request, 'ai:chat', `ai:chat:${auth.user.userId}`)
  if (rateErr) return rateErr

  let body: { messages?: IncomingMessage[] }
  try {
    body = (await request.json()) as { messages?: IncomingMessage[] }
  } catch {
    return badRequest('Invalid JSON body.')
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return badRequest('A non-empty "messages" array is required.')
  }
  if (body.messages.length > MAX_MESSAGES) {
    return badRequest(`Too many messages in the conversation (max ${MAX_MESSAGES}). Start a new conversation.`)
  }

  // Validate + normalize every turn; roles limited to user/assistant so a
  // client can never smuggle in a system/developer prompt-injection turn.
  const transcript: { role: 'user' | 'assistant'; content: string }[] = []
  for (const m of body.messages) {
    const role = m?.role
    const content = m?.content
    if (role !== 'user' && role !== 'assistant') {
      return badRequest('Each message role must be "user" or "assistant".')
    }
    if (typeof content !== 'string' || content.trim().length === 0) {
      return badRequest('Each message must have non-empty text content.')
    }
    if (content.length > MAX_CONTENT_CHARS) {
      return badRequest(`A message exceeds the ${MAX_CONTENT_CHARS}-character limit.`)
    }
    transcript.push({ role, content })
  }

  if (transcript[transcript.length - 1].role !== 'user') {
    return badRequest('The last message must come from the user.')
  }

  // Keep only the trailing turns to bound token usage
  const turns = transcript.slice(-MAX_TURNS_TO_MODEL)

  try {
    // Dynamic import: the SDK stays a server-side dependency and can never
    // leak into a client bundle.
    const { default: ZAI } = await import('z-ai-web-dev-sdk')
    const zai = await ZAI.create()

    const completion = await zai.chat.completions.create({
      // The system prompt leads as an assistant-role turn (SDK convention)
      // and is always server-controlled.
      messages: [
        { role: 'assistant', content: SYSTEM_PROMPT },
        ...turns,
      ],
      thinking: { type: 'disabled' },
    })

    const reply = completion.choices[0]?.message?.content?.trim()
    if (!reply) {
      return NextResponse.json(
        { error: 'The assistant returned an empty answer. Please try rephrasing your question.' },
        { status: 502, headers: NO_STORE },
      )
    }

    return NextResponse.json({ reply }, { headers: NO_STORE })
  } catch (err) {
    // Outcome-only logging — conversation contents never hit the logs.
    console.error(
      '[api/ai/chat] completion failed:',
      err instanceof Error ? `${err.name}: ${err.message}` : String(err).slice(0, 200)
    )
    // The SDK reads .z-ai-config (baseUrl + apiKey) from disk only — it
    // accepts no env vars. On a deployment without the file (fresh Render
    // host, secret not set), say so instead of a generic "try again".
    const msg = err instanceof Error ? err.message : String(err)
    if (msg.includes('Configuration file not found')) {
      return NextResponse.json(
        {
          error:
            'AI assistant is not configured on this deployment. An operator must set ' +
            'ZAI_API_KEY (and optionally ZAI_BASE_URL) in the service environment, ' +
            'then restart — the start script writes .z-ai-config from them.',
        },
        { status: 503, headers: NO_STORE },
      )
    }
    return NextResponse.json(
      { error: 'The assistant could not be reached right now. Please try again in a moment.' },
      { status: 502, headers: NO_STORE },
    )
  }
}
