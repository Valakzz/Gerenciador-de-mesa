// Atualização em tempo real via Server-Sent Events (GET /api/eventos).
// O EventSource nativo não envia o cabeçalho Authorization, por isso o stream é
// lido com fetch (através de window.apiFetch, que envia os cookies da sessão e renova o JWT).
(function () {
  const RECONNECT_MIN_MS = 2000;
  const RECONNECT_MAX_MS = 30000;
  const DEBOUNCE_MS = 250;

  function parseEvents(buffer, onEvent) {
    const blocks = buffer.split(/\r?\n\r?\n/);
    const rest = blocks.pop();
    for (const block of blocks) {
      let type = 'message';
      const data = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) type = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      }
      if (data.length) {
        let payload = null;
        try { payload = JSON.parse(data.join('\n')); } catch { payload = null; }
        onEvent(type, payload);
      }
    }
    return rest;
  }

  /**
   * Chama `refresh(escopos)` quando o servidor avisar de mudanças, ao reconectar,
   * quando a aba volta a ficar visível e, como rede de segurança, a cada
   * `fallbackMs` enquanto a aba está visível. Retorna uma função que encerra tudo.
   */
  function subscribeToChanges(refresh, { fallbackMs = 30000 } = {}) {
    let stopped = false;
    let controller = null;
    let reconnectDelay = RECONNECT_MIN_MS;
    let debounceTimer = null;
    const pendingScopes = new Set();

    function schedule(scopes) {
      (scopes || ['*']).forEach((scope) => pendingScopes.add(scope));
      window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        const scopesToRefresh = [...pendingScopes];
        pendingScopes.clear();
        Promise.resolve(refresh(scopesToRefresh)).catch((error) => console.error(error));
      }, DEBOUNCE_MS);
    }

    async function connect() {
      while (!stopped) {
        controller = new AbortController();
        try {
          const response = await window.apiFetch(`${window.AppUtils.API_BASE_URL}/eventos`, {
            headers: { Accept: 'text/event-stream' },
            signal: controller.signal
          });
          if (!response.ok || !response.body) throw new Error(`Falha no canal de eventos (${response.status})`);
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer = parseEvents(buffer + decoder.decode(value, { stream: true }), (type, payload) => {
              if (type === 'ready') {
                reconnectDelay = RECONNECT_MIN_MS;
                schedule(['*']); // ressincroniza o que possa ter mudado durante a desconexão
              } else if (type === 'change') {
                schedule(payload?.escopos);
              }
            });
          }
        } catch (error) {
          if (stopped) return;
          console.warn('Canal de atualização em tempo real indisponível; tentando novamente.', error.message);
        }
        if (stopped) return;
        await new Promise((resolve) => window.setTimeout(resolve, reconnectDelay));
        reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
      }
    }

    const fallbackTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') schedule(['*']);
    }, fallbackMs);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') schedule(['*']);
    };
    document.addEventListener('visibilitychange', onVisibility);
    connect();

    return function unsubscribe() {
      stopped = true;
      controller?.abort();
      window.clearInterval(fallbackTimer);
      window.clearTimeout(debounceTimer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }

  window.subscribeToChanges = subscribeToChanges;
  window.__parseServerSentEvents = parseEvents;
})();
