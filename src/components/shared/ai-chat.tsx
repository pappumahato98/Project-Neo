'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ScrollArea } from '@/components/ui/scroll-area'
import { apiFetch } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Bot, MessageSquare, RotateCcw, Send, Sparkles, User, X } from 'lucide-react'

/**
 * Meridian AI Assistant — a floating Z.AI-powered chat widget.
 *
 * English-only by design: every UI string here is English and the backend
 * system prompt pins the model's responses to English as well.
 *
 *   · Floating action button (bottom-right, above every module page)
 *   · Multi-turn conversation — history is kept client-side and sent with
 *     each request so the assistant keeps context
 *   · Suggested English starter prompts on a fresh conversation
 *   · Typing indicator, error banner with retry, Enter-to-send
 *   · Responses render as plain text (whitespace-pre-wrap) — never HTML
 *
 * Backend: POST /api/ai/chat via the app's authenticated apiFetch wrapper
 * (Bearer token + CSRF + silent refresh). The z-ai-web-dev-sdk runs
 * server-side only — it is never imported client-side.
 */

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

const SUGGESTED_PROMPTS = [
  'How do I check in a walk-in guest?',
  'Walk me through the night audit',
  'What VAT rates apply in Nepal?',
  'How does the POS shift handover work?',
]

const GREETING =
  "Hello! I'm the Meridian AI Assistant, powered by Z.AI. Ask me anything about running this hotel — front desk, housekeeping, POS, accounting, Nepal VAT and compliance, payroll, and the other modules. How can I help you today?"

function Bubble({ role, content }: ChatMessage) {
  return (
    <div className={cn('flex items-start gap-2', role === 'user' ? 'flex-row-reverse' : 'flex-row')}>
      <div
        className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
          role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
        )}
      >
        {role === 'user' ? <User className="h-4 w-4" aria-hidden="true" /> : <Bot className="h-4 w-4" aria-hidden="true" />}
      </div>
      <div
        className={cn(
          'max-w-[80%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm leading-relaxed',
          role === 'user' ? 'rounded-tr-sm bg-primary text-primary-foreground' : 'rounded-tl-sm bg-muted text-foreground'
        )}
      >
        {content}
      </div>
    </div>
  )
}

export function AiChat() {
  const [open, setOpen] = useState(false)
  // The transcript holds ONLY the real conversation — the canned greeting
  // is rendered separately and never travels to the model.
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Keep the newest message in view
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, isSending, open])

  // Focus the input when the panel opens
  useEffect(() => {
    if (open) textareaRef.current?.focus()
  }, [open])

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim()
      if (!text || isSending) return

      setError(null)
      setInput('')
      const snapshot = messages
      const outgoing = [...messages, { role: 'user' as const, content: text }]
      setMessages(outgoing)
      setIsSending(true)

      try {
        // apiFetch attaches the Bearer token / CSRF and handles the 401
        // silent-refresh dance; it throws friendly English Errors.
        const data = await apiFetch<{ reply: string }>('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messages: outgoing }),
        })

        if (!data?.reply) {
          throw new Error('The assistant returned an empty answer. Please try rephrasing your question.')
        }

        setMessages([...outgoing, { role: 'assistant', content: data.reply }])
      } catch (err) {
        // Roll back to the pre-send transcript; the text returns to the
        // composer so nothing the user typed is lost.
        setMessages(snapshot)
        setInput(text)
        setError(
          err instanceof Error && err.message
            ? err.message
            : 'Something went wrong. Please try again.'
        )
      } finally {
        setIsSending(false)
        textareaRef.current?.focus()
      }
    },
    [messages, isSending]
  )

  const resetConversation = useCallback(() => {
    setMessages([])
    setError(null)
    setInput('')
    textareaRef.current?.focus()
  }, [])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void send(input)
    }
  }

  const lastReply = messages.length > 0 ? messages[messages.length - 1].content : ''

  return (
    <>
      {/* Screen-reader announcements for new replies (visual users see the list) */}
      <p aria-live="polite" className="sr-only">
        {lastReply}
      </p>

      {/* Floating action button — a plain <button>, NOT the Button
          component: every Button variant carries `.btn-neon`, whose
          unlayered `position: relative` rule beats Tailwind's layered
          `fixed` utility and would unstick this FAB from the viewport. */}
      <button
        type="button"
        aria-label={open ? 'Close the AI assistant chat' : 'Open the AI assistant chat'}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'fixed bottom-6 right-6 z-50 flex h-14 w-14 items-center justify-center rounded-full',
          'bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 active:scale-95',
          'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 print:hidden'
        )}
      >
        {open ? <X className="h-6 w-6" aria-hidden="true" /> : <Sparkles className="h-6 w-6" aria-hidden="true" />}
      </button>

      {/* Chat panel */}
      {open && (
        <div
          role="dialog"
          aria-label="Meridian AI Assistant"
          className={cn(
            'fixed bottom-24 right-4 left-4 z-50 sm:left-auto sm:w-[420px]',
            'flex max-h-[min(70vh,560px)] flex-col overflow-hidden rounded-2xl border bg-background shadow-2xl',
            'print:hidden'
          )}
        >
          {/* Header */}
          <div className="flex items-center gap-3 border-b bg-primary px-4 py-3 text-primary-foreground">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-foreground/15">
              <Bot className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold leading-tight">Meridian AI Assistant</p>
              <p className="truncate text-xs opacity-80">Powered by Z.AI · Always replies in English</p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Clear the conversation"
              onClick={resetConversation}
              className="h-8 w-8 shrink-0 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close the chat"
              onClick={() => setOpen(false)}
              className="h-8 w-8 shrink-0 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          {/* Messages */}
          <ScrollArea className="flex-1 min-h-0">
            <div ref={scrollRef} className="flex flex-col gap-3 px-4 py-4">
              <Bubble role="assistant" content={GREETING} />
              {messages.map((m, i) => (
                <Bubble key={i} role={m.role} content={m.content} />
              ))}

              {/* Typing indicator */}
              {isSending && (
                <div className="flex items-start gap-2" aria-label="The assistant is typing">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <Bot className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="flex items-center gap-1 rounded-2xl rounded-tl-sm bg-muted px-4 py-3">
                    <span className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:0ms]" />
                    <span className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:150ms]" />
                    <span className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/60 [animation-delay:300ms]" />
                  </div>
                </div>
              )}

              {/* Suggested prompts — a fresh conversation only */}
              {messages.length === 0 && !isSending && (
                <div className="flex flex-col gap-2 pl-9">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" /> Try asking
                  </p>
                  {SUGGESTED_PROMPTS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => void send(p)}
                      className="rounded-xl border bg-background px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </ScrollArea>

          {/* Error banner */}
          {error && (
            <div
              role="alert"
              className="border-t border-destructive/20 bg-destructive/10 px-4 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          {/* Composer */}
          <div className="border-t p-3">
            <div className="flex items-end gap-2">
              <Textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask about front desk, POS, accounting, compliance…"
                aria-label="Type your message"
                rows={1}
                disabled={isSending}
                className="max-h-28 min-h-[44px] flex-1 resize-none text-sm"
              />
              <Button
                type="button"
                size="icon"
                aria-label="Send message"
                onClick={() => void send(input)}
                disabled={isSending || !input.trim()}
                className="h-11 w-11 shrink-0"
              >
                {isSending ? (
                  <span
                    className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                    aria-hidden="true"
                  />
                ) : (
                  <Send className="h-4 w-4" aria-hidden="true" />
                )}
              </Button>
            </div>
            <p className="mt-1.5 px-1 text-[11px] leading-snug text-muted-foreground">
              Enter to send · Shift+Enter for a new line · AI can make mistakes — verify important details.
            </p>
          </div>
        </div>
      )}
    </>
  )
}
