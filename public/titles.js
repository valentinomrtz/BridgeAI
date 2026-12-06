// Títulos de conversación: tras la primera respuesta, el modelo escribe un título breve
// que sintetiza el tema (en vez de copiar el principio del primer mensaje).
// Solo sustituye el título automático; nunca uno que el usuario haya cambiado a mano.
(function () {
  'use strict';

  const MAX = 60;
  const busy = new Set();

  const PROMPT = {
    es: 'Escribe un título breve (de 3 a 7 palabras) que resuma el tema de esta conversación, en el mismo idioma que el mensaje del usuario. Sin comillas, sin punto final, sin emojis y sin prefijos como «Título:». Responde solo con el título.',
    en: 'Write a short title (3 to 7 words) that summarizes the topic of this conversation, in the same language as the user\'s message. No quotes, no final period, no emojis and no prefixes like "Title:". Reply with the title only.',
  };

  const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((p) => p?.type === 'text').map((p) => p.text).join('\n') : '');

  // Limpia lo que devuelven los modelos pequeños: razonamiento, comillas, prefijos, markdown.
  function clean(raw) {
    let s = String(raw || '').replace(/<think>[\s\S]*?(<\/think>|$)/gi, '');
    s = s.split('\n').map((l) => l.trim()).find((l) => l) || '';
    s = s.replace(/^(t[íi]tulo|title)\s*[:：-]\s*/i, '')
      .replace(/[*_#`]/g, '')
      .replace(/^["'«“‘\s]+|["'»”’\s]+$/g, '')
      .replace(/[.。]+$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (s.length > MAX) s = s.slice(0, MAX - 1).replace(/\s+\S*$/, '').trimEnd() + '…';
    return s.length >= 3 ? s : '';
  }

  async function generate(ctx, userText, replyText) {
    const res = await fetch('/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.state.apiKey, 'X-BridgeAI-Lang': BridgeI18n.lang },
      body: JSON.stringify({
        model: ctx.state.model || 'auto',
        stream: false,
        temperature: 0.3,
        max_tokens: 40,
        messages: [
          { role: 'system', content: PROMPT[BridgeI18n.lang] || PROMPT.es },
          { role: 'user', content: 'Mensaje del usuario / User message:\n' + userText.slice(0, 1500) + (replyText ? '\n\nInicio de la respuesta / Start of the reply:\n' + replyText.slice(0, 400) : '') },
        ],
      }),
    });
    if (!res.ok) return '';
    const data = await res.json().catch(() => ({}));
    return clean(data.choices?.[0]?.message?.content);
  }

  // ctx: { state, api, autoTitle, stored, onTitle(title) }
  async function afterReply(ctx, reply) {
    const { state } = ctx;
    const id = state.activeId;
    if (!id || busy.has(id) || !reply || reply.error || !text(reply.content).trim()) return;
    const users = state.messages.filter((m) => m.role === 'user');
    if (users.length !== 1) return;                       // solo en el primer intercambio
    const auto = ctx.autoTitle(ctx.stored(state.messages));
    if (state.title && state.title !== auto) return;      // título puesto a mano
    const userText = text(users[0].content).trim();
    if (!userText) return;
    busy.add(id);
    try {
      const title = await generate(ctx, userText, text(reply.content));
      // Puede haber cambiado de chat o renombrado mientras tanto.
      if (!title || state.activeId !== id || (state.title && state.title !== auto)) return;
      await ctx.api('/api/conversations/' + id, { method: 'PUT', body: JSON.stringify({ title }) });
      ctx.onTitle(title);
    } catch { /* se queda el título automático */ } finally {
      busy.delete(id);
    }
  }

  window.BridgeTitles = { afterReply, _clean: clean };
})();
