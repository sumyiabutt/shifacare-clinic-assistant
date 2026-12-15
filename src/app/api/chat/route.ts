import { NextResponse } from 'next/server';
import { runAssistant } from '@/lib/ai';
import { getSessionUser } from '@/lib/auth';
import { getLastUserLang, getRecentMessages, saveChatMessage } from '@/lib/chat';
import {
  aiUnavailableReply,
  detectLang,
  emergencyReply,
  isAffirmative,
  isEmergency,
  isMedicalAdviceRequest,
  isNegative,
  isPrivacyProbe,
  medicalAdviceReply,
  privacyReply,
  type Lang,
} from '@/lib/lang';
import { buildPendingCard, cancelProposal, confirmProposal, getLatestPendingProposal } from '@/lib/proposals';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Chat history + the latest pending confirmation card (so it survives a page refresh). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Not logged in.' }, { status: 401 });
  if (user.role !== 'patient') {
    return NextResponse.json({ error: 'Only patients can use the chat.' }, { status: 403 });
  }
  try {
    const messages = await getRecentMessages(user.id, 60);
    const lang = await getLastUserLang(user.id);
    const pending = await getLatestPendingProposal(user.id);
    const card = pending ? await buildPendingCard(pending, lang) : null;
    return NextResponse.json({
      messages: messages.map((m) => ({ id: m.id, role: m.role, content: m.content })),
      pendingProposal: card,
    });
  } catch (err) {
    console.error('[chat GET]', err);
    return NextResponse.json({ error: 'Could not load chat history.' }, { status: 500 });
  }
}

/**
 * Send one patient message. Responds with NDJSON events (one JSON object per line):
 *   { type: "status", text }            progress message while working
 *   { type: "final", reply, proposal }  final assistant reply + optional confirmation card
 * Order of handling:
 *   1. save the user message
 *   2. emergency keyword pre-check (backend only, no AI call)
 *   3. privacy probe pre-check (backend only, no AI call)
 *   4. medical advice (diagnosis / medicine / dose) pre-check (backend only, no AI call)
 *   5. typed "yes"/"haan" or "no"/"nahi" → confirm/cancel the latest pending proposal (backend only)
 *   6. otherwise call the AI tool-calling loop
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Not logged in.' }, { status: 401 });
  if (user.role !== 'patient') {
    return NextResponse.json({ error: 'Only patients can use the chat.' }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1000) : '';
  if (!message) return NextResponse.json({ error: 'Message is required.' }, { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: Record<string, unknown>) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        } catch {
          // client disconnected
        }
      };
      const lang: Lang = detectLang(message);

      try {
        await saveChatMessage(user.id, 'user', message);
        send({ type: 'status', text: 'Understanding your request...' });

        if (isEmergency(message)) {
          const reply = emergencyReply(lang);
          await saveChatMessage(user.id, 'assistant', reply);
          send({ type: 'final', reply, proposal: null, changed: false });
          return;
        }

        if (isPrivacyProbe(message)) {
          const reply = privacyReply(lang);
          await saveChatMessage(user.id, 'assistant', reply);
          send({ type: 'final', reply, proposal: null, changed: false });
          return;
        }

        if (isMedicalAdviceRequest(message)) {
          const reply = medicalAdviceReply(lang);
          await saveChatMessage(user.id, 'assistant', reply);
          send({ type: 'final', reply, proposal: null, changed: false });
          return;
        }

        const pending = await getLatestPendingProposal(user.id);
        if (pending) {
          if (isAffirmative(message)) {
            const result = await confirmProposal(user, pending.id, lang);
            await saveChatMessage(user.id, 'assistant', result.reply);
            send({ type: 'final', reply: result.reply, proposal: null, changed: result.ok });
            return;
          }
          if (isNegative(message)) {
            const result = await cancelProposal(user, pending.id, lang);
            await saveChatMessage(user.id, 'assistant', result.reply);
            send({ type: 'final', reply: result.reply, proposal: null, changed: false });
            return;
          }
        }

        const history = (await getRecentMessages(user.id, 16)).map((m) => ({ role: m.role, content: m.content }));
        const result = await runAssistant({
          user,
          history,
          lang,
          gatewayToken: req.headers.get('x-vercel-oidc-token'),
          onStatus: (text) => send({ type: 'status', text }),
        });
        await saveChatMessage(user.id, 'assistant', result.reply);
        send({ type: 'final', reply: result.reply, proposal: result.proposal, changed: false });
      } catch (err) {
        console.error('[chat POST]', err);
        send({ type: 'final', reply: aiUnavailableReply(lang), proposal: null, changed: false, error: true });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
