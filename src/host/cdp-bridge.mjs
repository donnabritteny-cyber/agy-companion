import { readFileSync, watch } from 'node:fs';
import { join } from 'node:path';
import { buildRendererBundle } from './bundle-builder.mjs';
import { getDevToolsPortFile } from './paths.mjs';

export const CDP_BINDING_NAME = '__agCompanionHost';
export const CDP_RECEIVE_FN = '__agCompanionReceive';
const HUB_TITLE_RE = /(?:(?:^| - |\(\d+\) )Antigravity(?:\s*(?:\([^)]+\)|\[[^\]]+\]))?|(?:\s|^)(?:\((?:SSH|WSL):\s*[^)]+\)|\[(?:SSH|WSL):\s*[^\]]+\]))$/;
const HUB_PATH_RE = /^\/(?:c\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|powertools|customizations|automations)(?:\/|$)/;

export function isLoopbackHttpsPage(target) {
  try {
    const url = new URL(target?.url || '');
    return (
      target?.type === 'page' &&
      url.protocol === 'https:' &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

export function isHubTarget(target) {
  if (!isLoopbackHttpsPage(target)) return false;
  try {
    return HUB_TITLE_RE.test(target?.title || '') || HUB_PATH_RE.test(new URL(target.url).pathname);
  } catch {
    return false;
  }
}

export function readDebugPort(portFile) {
  if (process.env.AG_CDP_PORT) {
    const envPort = Number.parseInt(process.env.AG_CDP_PORT, 10);
    if (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535) return envPort;
  }
  try {
    const raw = readFileSync(portFile, 'utf8');
    const port = Number.parseInt(raw.split(/\r?\n/)[0].trim(), 10);
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
}

export function connectCdp(wsUrl, { WebSocketImpl = globalThis.WebSocket } = {}) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocketImpl(wsUrl);
    const pending = new Map();
    const listeners = new Set();
    let seq = 0;

    const timer = setTimeout(() => {
      try {
        socket.close();
      } catch {}
      reject(new Error('CDP connection timeout'));
    }, 4000);

    const failAll = (msg) => {
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error(msg));
      }
      pending.clear();
    };

    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('CDP socket error'));
    });

    socket.addEventListener('close', () => {
      clearTimeout(timer);
      failAll('CDP connection closed');
    });

    socket.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.id != null && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        clearTimeout(entry.timer);
        pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'));
        else entry.resolve(msg.result);
        return;
      }
      for (const fn of listeners) {
        try {
          fn(msg);
        } catch {}
      }
    });

    socket.addEventListener('open', () => {
      clearTimeout(timer);
      resolve({
        socket,
        onEvent(fn) {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        send(method, params = {}) {
          if (socket.readyState !== 1) {
            return Promise.reject(new Error('CDP socket not open'));
          }
          return new Promise((res, rej) => {
            const id = ++seq;
            const timeoutMs = method === 'Runtime.evaluate' ? 12000 : 5000;
            const reqTimer = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`${method} timeout`));
            }, timeoutMs);
            pending.set(id, { resolve: res, reject: rej, timer: reqTimer });
            socket.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          try {
            socket.close();
          } catch {}
        },
      });
    });
  });
}

/**
 * Start non-intrusive, read-only CDP injection & RPC bridge.
 * Never kills or relaunches the Antigravity host process.
 */
export function startCdpBridge({
  rootDir,
  version = '0.1.0',
  portFile = getDevToolsPortFile(),
  onRpc,
  getInitialState = () => ({}),
  onStatus = () => {},
  pollIntervalMs = 4500,
  watchRenderer = true,
} = {}) {
  const clients = new Map();
  let stopped = false;
  let polling = false;
  let watcher = null;
  let reloadTimer = 0;

  async function injectClient(client, targetOrigin) {
    const bundle = buildRendererBundle({
      rootDir,
      origin: targetOrigin,
      version,
      initialState: await Promise.resolve(getInitialState()),
    });

    if (client.scriptId) {
      try {
        await client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: client.scriptId });
      } catch {}
    }

    const installed = await client.send('Page.addScriptToEvaluateOnNewDocument', { source: bundle.script });
    client.scriptId = installed?.identifier || '';
    client.bundleHash = bundle.hash;

    const evaluated = await client.send('Runtime.evaluate', { expression: bundle.script });
    if (evaluated?.exceptionDetails) {
      throw new Error(evaluated.exceptionDetails.text || 'Renderer injection failed');
    }
  }

  async function attachTarget(target) {
    const origin = new URL(target.url).origin;
    const client = await connectCdp(target.webSocketDebuggerUrl);
    client.origin = origin;
    client.endpoint = target.webSocketDebuggerUrl;
    client.scriptId = '';
    client.bundleHash = '';
    clients.set(target.id, client);

    client.onEvent(async (event) => {
      if (event?.method !== 'Runtime.bindingCalled') return;
      if (event.params?.name !== CDP_BINDING_NAME) return;
      let request;
      try {
        request = JSON.parse(event.params.payload || '{}');
      } catch {
        return;
      }
      if (!request || request.id == null) return;
      let reply;
      try {
        reply = await onRpc(request);
      } catch (err) {
        reply = { error: err?.message || 'RPC error' };
      }
      try {
        await client.send('Runtime.evaluate', {
          expression: `globalThis.${CDP_RECEIVE_FN}?.(${JSON.stringify(request.id)}, ${JSON.stringify(reply)})`,
          contextId: event.params.executionContextId,
        });
      } catch {
        // Execution context may have navigated; ignore cleanly.
      }
    });

    await client.send('Runtime.enable');
    await client.send('Runtime.addBinding', { name: CDP_BINDING_NAME });

    const probeRes = await client.send('Runtime.evaluate', {
      expression: `Boolean(/Antigravity\\//.test(navigator.userAgent||'')||globalThis.electronNative||globalThis.createFileRoute)`,
      returnByValue: true,
    });
    if (probeRes?.result?.value === false) {
      client.close();
      clients.delete(target.id);
      return;
    }

    await client.send('Page.enable');
    await injectClient(client, origin);
    onStatus(`Attached to hub window (${origin})`);
  }

  async function poll() {
    if (stopped || polling) return;
    polling = true;
    try {
      const port = readDebugPort(portFile);
      if (!port) return;
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) return;
      const targets = await res.json();
      if (!Array.isArray(targets)) return;

      const hubs = targets.filter(
        (t) => isHubTarget(t) || (isLoopbackHttpsPage(t) && clients.get(t.id)?.origin === new URL(t.url).origin),
      );
      const hubIds = new Set(hubs.map((t) => t.id));

      for (const [id, client] of clients) {
        if (!hubIds.has(id)) {
          client.close();
          clients.delete(id);
        }
      }

      for (const target of hubs) {
        let client = clients.get(target.id);
        try {
          const origin = new URL(target.url).origin;
          if (client && (client.origin !== origin || client.endpoint !== target.webSocketDebuggerUrl)) {
            client.close();
            clients.delete(target.id);
            client = null;
          }
          if (!client) {
            await attachTarget(target);
          } else {
            const bundle = buildRendererBundle({
              rootDir,
              origin: client.origin,
              version,
              initialState: await Promise.resolve(getInitialState()),
            });
            const check = await client.send('Runtime.evaluate', {
              expression: `location.origin === ${JSON.stringify(client.origin)} && document.readyState !== 'loading' && globalThis.__agCompanion?.hash !== ${JSON.stringify(bundle.hash)} && !globalThis.__agCompanionBootPending`,
              returnByValue: true,
            });
            if (check?.result?.value === true) {
              await injectClient(client, client.origin);
              onStatus(`Hot-reloaded renderer (${bundle.hash})`);
            }
          }
        } catch {
          clients.get(target.id)?.close();
          clients.delete(target.id);
        }
      }
    } catch {
      // DevTools endpoint may not be up yet; stay silent until next poll.
    } finally {
      polling = false;
    }
  }

  async function hotReloadAll() {
    if (stopped) return;
    for (const [id, client] of clients) {
      try {
        await injectClient(client, client.origin);
      } catch {
        client.close();
        clients.delete(id);
      }
    }
  }

  async function broadcastFollowups(followupsState) {
    if (stopped || !followupsState) return;
    const expr = `try { globalThis.__agCompanion?.applyFollowups?.(${JSON.stringify(followupsState)}); } catch {}`;
    await Promise.allSettled(
      Array.from(clients.values()).map((client) => client.send('Runtime.evaluate', { expression: expr })),
    );
  }

  async function broadcastTurnFinished(payload = {}) {
    if (stopped) return;
    const expr = `try { globalThis.__agCompanion?.notifyTurnFinished?.(${JSON.stringify(payload)}); } catch {}`;
    await Promise.allSettled(
      Array.from(clients.values()).map((client) => client.send('Runtime.evaluate', { expression: expr })),
    );
  }

  if (watchRenderer) {
    try {
      watcher = watch(join(rootDir, 'src', 'renderer'), () => {
        if (stopped) return;
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          void hotReloadAll();
        }, 180);
      });
    } catch {
      watcher = null;
    }
  }

  const timer = setInterval(() => {
    void poll();
  }, pollIntervalMs);
  timer.unref?.();
  void poll();

  async function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    clearTimeout(reloadTimer);
    try {
      watcher?.close();
    } catch {}

    await Promise.allSettled(
      Array.from(clients.values()).map(async (client) => {
        try {
          if (client.scriptId) {
            await client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: client.scriptId });
          }
        } catch {}
        try {
          await client.send('Runtime.evaluate', {
            expression: `try { globalThis.__agCompanion?.dispose?.(); } catch {}`,
          });
        } catch {}
        client.close();
      }),
    );
    clients.clear();
  }

  return {
    stop,
    poll,
    hotReloadAll,
    broadcastFollowups,
    broadcastTurnFinished,
    clientCount: () => clients.size,
  };
}
