// BEGIN LOCAL RUNTIME PANEL
;
/* Sidebar Runtime Monitor button + theme-adaptive popover for Terminals, Sidecars, and Tasks. */
;(() => {
  'use strict';
  if (window.self !== window.top) return;
  if (window.__agyRuntimePanelInstalled) return;
  window.__agyRuntimePanelInstalled = true;

  const ipc = typeof electron_1 !== 'undefined' ? electron_1.ipcRenderer : null;

  let alive = true;
  let open = false;
  let activeTab = 'terminals';
  let loading = false;
  let busyKey = '';
  let errorText = '';

  let terminals = [];
  let sidecars = [];
  let tasks = [];

  let csrf = '';
  let host = null;
  let shadow = null;
  let btnHost = null;
  let btnShadow = null;
  let observer = null;
  let mountTimer = 0;
  let syncTimer = 0;

  const clean = (v) => {
    const s = String(v || '').trim();
    return s && s !== '[REDACTED]' ? s : '';
  };

  async function getCsrf(force = false) {
    const find = (s) => clean(String(s || '').match(/"?csrfToken"?\s*:\s*"([^"]+)"/)?.[1]);
    const fromStore = (skip = '') => {
      const out = [];
      try { out.push(clean(localStorage.getItem('agy_session_csrf_token'))); } catch {}
      if (typeof document.cookie === 'string') {
        try {
          const hit = document.cookie.split('; ').find((x) => x.startsWith('csrfToken='));
          if (hit) out.push(clean(hit.slice(10)));
        } catch {}
      }
      return out.find((v) => v && v !== skip) || '';
    };
    const prev = force ? csrf : '';
    if (force) csrf = '';
    if (!csrf && !force) {
      csrf = fromStore() || [...document.scripts].map((s) => find(s.textContent)).find(Boolean) || '';
    }
    if (!csrf) {
      try {
        const r = await fetch('/', { cache: 'no-store' });
        if (r.ok) csrf = find(await r.text());
      } catch {}
    }
    if (!csrf && force) csrf = fromStore(prev);
    return csrf;
  }

  async function lsRpc(method, body = '{}') {
    if (!/^https:\/\/127\.0\.0\.1:\d+$/.test(location.origin)) return null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await getCsrf(attempt > 0);
      if (!token) return null;
      const r = await fetch('/exa.language_server_pb.LanguageServerService/' + method, {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': token,
        },
        body,
      }).catch(() => null);
      if (!r) return null;
      if (r.status === 401 || r.status === 403) {
        csrf = '';
        continue;
      }
      if (!r.ok) {
        const txt = await r.text().catch(() => '');
        throw new Error(txt || `RPC ${method} failed (${r.status})`);
      }
      return r.json().catch(() => ({}));
    }
    return null;
  }

  function sidecarStatusKind(st) {
    const s = String(st || '');
    if (/RUNNING|READY|HEALTHY/i.test(s)) return 'running';
    if (/STARTING|PENDING/i.test(s)) return 'pending';
    if (/ERROR|FAILED|CRASH/i.test(s)) return 'error';
    return 'idle';
  }

  function cleanStatusLabel(raw, prefix) {
    const s = String(raw || '').trim();
    if (!s) return 'unknown';
    return s.replace(new RegExp('^' + prefix), '').toLowerCase().replace(/_/g, ' ');
  }

  async function refreshState(showSpinner = false) {
    if (!alive) return;
    if (showSpinner) {
      loading = true;
      render();
    }
    try {
      const [termRes, scRes, taskRes] = await Promise.all([
        lsRpc('ListTerminals', '{}').catch((err) => {
          errorText = String(err?.message || err);
          return null;
        }),
        lsRpc('GetSidecars', '{}').catch(() => null),
        lsRpc('ListBackgroundTasks', '{}').catch(() => null),
      ]);

      if (termRes) {
        errorText = '';
        terminals = Array.isArray(termRes.terminals) ? termRes.terminals : [];
      }
      if (scRes) {
        sidecars = Array.isArray(scRes.sidecars) ? scRes.sidecars : [];
      }
      if (taskRes) {
        tasks = Array.isArray(taskRes.tasks) ? taskRes.tasks : [];
      }
    } finally {
      loading = false;
      render();
    }
  }

  async function closeTerminal(terminalId) {
    if (!terminalId || busyKey) return;
    busyKey = `term:${terminalId}`;
    errorText = '';
    render();
    try {
      await lsRpc('CloseTerminal', JSON.stringify({ terminalId }));
      await refreshState(false);
    } catch (err) {
      errorText = String(err?.message || err || 'Failed to close terminal');
    } finally {
      busyKey = '';
      render();
    }
  }

  async function manageSidecar(sidecarId, action) {
    if (!sidecarId || busyKey) return;
    busyKey = `sc:${sidecarId}`;
    errorText = '';
    render();
    try {
      await lsRpc('ManageSidecar', JSON.stringify({ sidecarId, action }));
      await refreshState(false);
    } catch (err) {
      errorText = String(err?.message || err || 'Sidecar action failed');
    } finally {
      busyKey = '';
      render();
    }
  }

  async function stopTask(conversationId) {
    if (!conversationId || busyKey) return;
    busyKey = `task:${conversationId}`;
    errorText = '';
    render();
    try {
      await lsRpc('CancelCascadeInvocation', JSON.stringify({
        cascadeId: conversationId,
        killBackgroundTasks: true,
      }));
      await refreshState(false);
    } catch (err) {
      errorText = String(err?.message || err || 'Failed to stop task');
    } finally {
      busyKey = '';
      render();
    }
  }

  async function openCwd(cwd) {
    if (!cwd || !ipc || typeof ipc.invoke !== 'function') return;
    const res = await ipc.invoke('runtime-panel:open-cwd', { cwd }).catch((e) => ({ ok: false, error: String(e) }));
    if (res && !res.ok && res.error) {
      errorText = res.error;
      render();
    }
  }

  function readThemePalette() {
    const shell = document.querySelector('.agy-shell') || document.body;
    const cs = getComputedStyle(shell);
    const bodyCs = getComputedStyle(document.body);
    const pick = (name, fallback) => {
      const v = cs.getPropertyValue(name).trim() || bodyCs.getPropertyValue(name).trim();
      return v || fallback;
    };
    const isLight = document.body.dataset.awMode === 'light';
    return {
      isLight,
      panel: pick('--popover', isLight ? '#f6f7fb' : '#0a081e'),
      card: pick('--card', isLight ? '#ffffff' : '#181436'),
      border: pick('--border', isLight ? '#d0d5e2' : '#3c3570'),
      fg: pick('--foreground', isLight ? '#171923' : '#eeeaff'),
      muted: pick('--muted-foreground', isLight ? '#5a6275' : '#b8b0d8'),
      accent: pick('--primary', isLight ? '#5b46c4' : '#b9a3ff'),
      font: bodyCs.fontFamily || 'system-ui, -apple-system, sans-serif',
    };
  }

  function findSettingsButton() {
    const sidebar =
      document.querySelector('[aria-label="Sidebar"]') ||
      document.querySelector('nav.bg-sidebar') ||
      document.querySelector('.agy-inset-shell > div:first-child');
    const root = sidebar || document;
    const candidates = root.querySelectorAll('button, a, [role="button"]');
    const skipIds = new Set([
      'agy-sessions-panel-btn-host',
      'agy-runtime-panel-btn-host',
      'agy-ctx-panel-btn-host',
      'agy-mcp-panel-btn-host',
      'agy-fast-switch-btn-host',
    ]);
    let best = null;
    for (const el of candidates) {
      if (skipIds.has(el.id) || [...skipIds].some((id) => el.closest('#' + id))) continue;
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (/^Settings$/i.test(txt)) {
        const r = el.getBoundingClientRect();
        if (r.width > 16 && r.height > 16 && r.left < 380 && r.top > window.innerHeight * 0.45) {
          best = el;
        }
      }
    }
    return best;
  }

  function svgEl(paths, size = 15, strokeWidth = 1.65) {
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('width', String(size));
    s.setAttribute('height', String(size));
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', String(strokeWidth));
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const p = document.createElementNS(ns, d.tag || 'path');
      for (const [k, v] of Object.entries(d)) {
        if (k !== 'tag') p.setAttribute(k, String(v));
      }
      s.appendChild(p);
    }
    return s;
  }

  function iconTerminal(size = 15) {
    return svgEl([
      { d: 'M4 17l6-6-6-6' },
      { d: 'M12 19h8' },
    ], size);
  }

  function iconRefresh(size = 13) {
    return svgEl([
      { d: 'M21 12a9 9 0 1 1-2.64-6.36' },
      { d: 'M21 3v6h-6' },
    ], size);
  }

  function iconStop(size = 12) {
    return svgEl([
      { tag: 'rect', x: '5', y: '5', width: '14', height: '14', rx: '2' },
    ], size);
  }

  function iconFolder(size = 12) {
    return svgEl([
      { d: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z' },
    ], size);
  }

  function ensurePopoverHost() {
    if (host && host.isConnected) return;
    host = document.createElement('div');
    host.id = 'agy-runtime-panel-host';
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483003;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        *, *::before, *::after { box-sizing: border-box; }
        .rp-panel {
          position: fixed;
          pointer-events: auto;
          width: 364px;
          max-width: calc(100vw - 20px);
          max-height: min(500px, calc(100vh - 88px));
          display: flex;
          flex-direction: column;
          gap: 8px;
          padding: 10px;
          border-radius: 10px;
          font-family: var(--rp-font);
          color: var(--rp-fg);
          background: color-mix(in srgb, var(--rp-panel) 92%, transparent);
          backdrop-filter: blur(24px);
          -webkit-backdrop-filter: blur(24px);
          border: 1px solid color-mix(in srgb, var(--rp-border) 55%, transparent);
          box-shadow: 0 14px 40px rgba(0,0,0,0.48), 0 0 0 1px color-mix(in srgb, var(--rp-accent) 14%, transparent);
          transform-origin: bottom left;
        }
        .rp-panel[hidden] { display: none; }
        .rp-panel:not([hidden]) { animation: rp-pop .14s cubic-bezier(.16,1,.3,1); }
        @keyframes rp-pop {
          from { opacity: 0; transform: translateY(6px) scale(.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .rp-head {
          display: flex;
          align-items: center;
          gap: 7px;
          padding: 2px 4px 6px;
          border-bottom: 1px solid color-mix(in srgb, var(--rp-border) 35%, transparent);
        }
        .rp-head-title { font-size: 12.5px; font-weight: 600; }
        .rp-spacer { flex: 1; }
        .rp-tabs {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 4px;
          padding: 3px;
          border-radius: 8px;
          background: color-mix(in srgb, var(--rp-card) 55%, transparent);
          border: 1px solid color-mix(in srgb, var(--rp-border) 30%, transparent);
        }
        .rp-tab {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 4px;
          border: 0;
          border-radius: 6px;
          padding: 5px 4px;
          background: transparent;
          color: var(--rp-muted);
          font: inherit;
          font-size: 11px;
          font-weight: 500;
          cursor: pointer;
        }
        .rp-tab:hover { color: var(--rp-fg); }
        .rp-tab[data-active="true"] {
          background: color-mix(in srgb, var(--rp-accent) 20%, var(--rp-card));
          color: var(--rp-fg);
          font-weight: 600;
        }
        .rp-cnt { font-size: 9.5px; opacity: 0.8; font-variant-numeric: tabular-nums; }
        .rp-list {
          display: flex;
          flex-direction: column;
          gap: 6px;
          overflow-y: auto;
          max-height: 320px;
          padding-right: 2px;
          scrollbar-width: thin;
        }
        .rp-card {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 8px 9px;
          border-radius: 8px;
          border: 1px solid color-mix(in srgb, var(--rp-border) 34%, transparent);
          background: color-mix(in srgb, var(--rp-card) 60%, transparent);
          min-width: 0;
        }
        .rp-dot {
          flex-shrink: 0;
          width: 8px;
          height: 8px;
          border-radius: 999px;
          background: var(--rp-muted);
        }
        .rp-dot[data-state="running"] { background: #5eead4; box-shadow: 0 0 8px rgba(94, 234, 212, 0.6); }
        .rp-dot[data-state="pending"] { background: #fbbf24; }
        .rp-dot[data-state="error"] { background: #ff7b8d; }
        .rp-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
        .rp-top { display: flex; align-items: center; gap: 5px; min-width: 0; }
        .rp-name {
          font-size: 12px;
          font-weight: 600;
          color: var(--rp-fg);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .rp-badge {
          flex-shrink: 0;
          font-size: 9.5px;
          padding: 1px 5px;
          border-radius: 4px;
          color: var(--rp-accent);
          background: color-mix(in srgb, var(--rp-accent) 14%, transparent);
          font-variant-numeric: tabular-nums;
        }
        .rp-sub {
          font-size: 10.5px;
          color: var(--rp-muted);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .rp-sub.err { color: #ff8596; }
        .rp-actions { display: flex; align-items: center; gap: 3px; flex-shrink: 0; }
        .rp-icon-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 24px;
          height: 24px;
          border: 0;
          border-radius: 6px;
          background: transparent;
          color: var(--rp-muted);
          cursor: pointer;
        }
        .rp-icon-btn:hover { background: color-mix(in srgb, var(--rp-fg) 10%, transparent); color: var(--rp-fg); }
        .rp-icon-btn.danger:hover { background: color-mix(in srgb, #ff5d73 16%, transparent); color: #ff7b8d; }
        .rp-icon-btn:disabled { opacity: 0.45; cursor: wait; }
        .rp-empty {
          padding: 18px 10px;
          text-align: center;
          font-size: 11.5px;
          color: var(--rp-muted);
        }
        .rp-foot {
          display: flex;
          gap: 6px;
          padding-top: 4px;
          border-top: 1px solid color-mix(in srgb, var(--rp-border) 35%, transparent);
        }
        .rp-btn {
          flex: 1;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          height: 29px;
          border-radius: 7px;
          font: inherit;
          font-size: 11.5px;
          font-weight: 500;
          cursor: pointer;
          color: var(--rp-fg);
          background: color-mix(in srgb, var(--rp-accent) 16%, var(--rp-card));
          border: 1px solid color-mix(in srgb, var(--rp-accent) 42%, transparent);
        }
        .rp-btn:hover { background: color-mix(in srgb, var(--rp-accent) 24%, var(--rp-card)); }
        .rp-status { font-size: 10.5px; color: #ff8596; padding: 2px 4px 0; word-break: break-word; }
      </style>
      <div class="rp-panel" hidden role="dialog" aria-label="Runtime Monitor">
        <div class="rp-head"></div>
        <div class="rp-tabs"></div>
        <div class="rp-list"></div>
        <div class="rp-foot"></div>
        <div class="rp-status" hidden></div>
      </div>
    `;
    document.body.appendChild(host);
  }

  function applyPaletteVars() {
    const p = readThemePalette();
    const apply = (el) => {
      if (!el) return;
      el.style.setProperty('--rp-panel', p.panel);
      el.style.setProperty('--rp-card', p.card);
      el.style.setProperty('--rp-border', p.border);
      el.style.setProperty('--rp-fg', p.fg);
      el.style.setProperty('--rp-muted', p.muted);
      el.style.setProperty('--rp-accent', p.accent);
      el.style.setProperty('--rp-font', p.font);
    };
    apply(host);
    apply(btnHost);
  }

  function positionPanel() {
    if (!shadow || !open) return;
    const panel = shadow.querySelector('.rp-panel');
    if (!panel || !btnHost) return;
    const r = btnHost.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - 374));
    const bottom = Math.max(12, window.innerHeight - r.top + 8);
    panel.style.left = Math.round(left) + 'px';
    panel.style.bottom = Math.round(bottom) + 'px';
  }

  function togglePanel(next) {
    open = typeof next === 'boolean' ? next : !open;
    errorText = '';
    if (open) {
      ensurePopoverHost();
      applyPaletteVars();
      render();
      positionPanel();
      void refreshState(true);
    } else {
      render();
    }
  }

  function renderButton() {
    if (!btnShadow) return;
    const btn = btnShadow.querySelector('.rp-nav-btn');
    if (!btn) return;
    btn.setAttribute('aria-expanded', String(open));
    btn.toggleAttribute('data-open', open);
    const narrow = btnHost && btnHost.getBoundingClientRect().width < 96;
    const label = btnShadow.querySelector('.rp-nav-label');
    const pill = btnShadow.querySelector('.rp-nav-pill');
    const activeSidecars = sidecars.filter((s) => sidecarStatusKind(s.status) === 'running').length;
    const totalActive = terminals.length + activeSidecars + tasks.length;
    if (label) label.hidden = Boolean(narrow);
    if (pill) {
      pill.textContent = String(totalActive);
      pill.hidden = Boolean(narrow);
      pill.title = `${terminals.length} terminals, ${activeSidecars} running sidecars, ${tasks.length} tasks`;
    }
  }

  function renderList() {
    if (!shadow) return;
    const list = shadow.querySelector('.rp-list');
    if (!list) return;
    const cards = [];

    if (activeTab === 'terminals') {
      for (const t of terminals) {
        const card = document.createElement('div');
        card.className = 'rp-card';
        const dot = document.createElement('span');
        dot.className = 'rp-dot';
        dot.dataset.state = 'running';

        const info = document.createElement('div');
        info.className = 'rp-info';
        const top = document.createElement('div');
        top.className = 'rp-top';
        const name = document.createElement('span');
        name.className = 'rp-name';
        name.textContent = t.title || t.terminalId || 'Terminal';
        top.appendChild(name);
        if (t.pid) {
          const pid = document.createElement('span');
          pid.className = 'rp-badge';
          pid.textContent = `PID ${t.pid}`;
          top.appendChild(pid);
        }
        const sub = document.createElement('div');
        sub.className = 'rp-sub';
        sub.textContent = t.cwd || t.terminalId || '';
        sub.title = sub.textContent;
        info.append(top, sub);

        const actions = document.createElement('div');
        actions.className = 'rp-actions';
        if (t.cwd && ipc && typeof ipc.invoke === 'function') {
          const dirBtn = document.createElement('button');
          dirBtn.type = 'button';
          dirBtn.className = 'rp-icon-btn';
          dirBtn.title = 'Open working directory';
          dirBtn.appendChild(iconFolder(12));
          dirBtn.onclick = () => void openCwd(t.cwd);
          actions.appendChild(dirBtn);
        }
        const killBtn = document.createElement('button');
        killBtn.type = 'button';
        killBtn.className = 'rp-icon-btn danger';
        killBtn.title = 'Close terminal';
        killBtn.disabled = busyKey === `term:${t.terminalId}`;
        killBtn.appendChild(iconStop(12));
        killBtn.onclick = () => void closeTerminal(t.terminalId);
        actions.appendChild(killBtn);

        card.append(dot, info, actions);
        cards.push(card);
      }
    } else if (activeTab === 'sidecars') {
      for (const sc of sidecars) {
        const stKind = sidecarStatusKind(sc.status);
        const card = document.createElement('div');
        card.className = 'rp-card';
        const dot = document.createElement('span');
        dot.className = 'rp-dot';
        dot.dataset.state = stKind;

        const info = document.createElement('div');
        info.className = 'rp-info';
        const top = document.createElement('div');
        top.className = 'rp-top';
        const name = document.createElement('span');
        name.className = 'rp-name';
        name.textContent = sc.config?.name || sc.sidecarId || 'Sidecar';
        top.appendChild(name);
        if (sc.webPort) {
          const port = document.createElement('span');
          port.className = 'rp-badge';
          port.textContent = `:${sc.webPort}`;
          top.appendChild(port);
        }
        const sub = document.createElement('div');
        sub.className = 'rp-sub' + (sc.lastError ? ' err' : '');
        sub.textContent = sc.lastError || cleanStatusLabel(sc.status, 'SIDECAR_STATUS_');
        sub.title = sub.textContent;
        info.append(top, sub);

        const actions = document.createElement('div');
        actions.className = 'rp-actions';
        const restartBtn = document.createElement('button');
        restartBtn.type = 'button';
        restartBtn.className = 'rp-icon-btn';
        restartBtn.title = 'Restart sidecar';
        restartBtn.disabled = busyKey === `sc:${sc.sidecarId}`;
        restartBtn.appendChild(iconRefresh(12));
        restartBtn.onclick = () => void manageSidecar(sc.sidecarId, 'SIDECAR_ACTION_RESTART');
        actions.appendChild(restartBtn);

        const stopBtn = document.createElement('button');
        stopBtn.type = 'button';
        stopBtn.className = 'rp-icon-btn danger';
        stopBtn.title = stKind === 'running' ? 'Disable sidecar' : 'Enable sidecar';
        stopBtn.disabled = busyKey === `sc:${sc.sidecarId}`;
        stopBtn.appendChild(iconStop(12));
        stopBtn.onclick = () =>
          void manageSidecar(
            sc.sidecarId,
            stKind === 'running' ? 'SIDECAR_ACTION_DISABLE' : 'SIDECAR_ACTION_ENABLE'
          );
        actions.appendChild(stopBtn);

        card.append(dot, info, actions);
        cards.push(card);
      }
    } else {
      for (const tk of tasks) {
        const card = document.createElement('div');
        card.className = 'rp-card';
        const dot = document.createElement('span');
        dot.className = 'rp-dot';
        dot.dataset.state = 'running';

        const info = document.createElement('div');
        info.className = 'rp-info';
        const top = document.createElement('div');
        top.className = 'rp-top';
        const name = document.createElement('span');
        name.className = 'rp-name';
        name.textContent = tk.task?.name || tk.task?.title || tk.conversationId || 'Background task';
        top.appendChild(name);
        const sub = document.createElement('div');
        sub.className = 'rp-sub';
        sub.textContent = tk.task?.status || tk.conversationId || '';
        info.append(top, sub);

        const actions = document.createElement('div');
        actions.className = 'rp-actions';
        if (tk.conversationId) {
          const stopBtn = document.createElement('button');
          stopBtn.type = 'button';
          stopBtn.className = 'rp-icon-btn danger';
          stopBtn.title = 'Stop background task';
          stopBtn.disabled = busyKey === `task:${tk.conversationId}`;
          stopBtn.appendChild(iconStop(12));
          stopBtn.onclick = () => void stopTask(tk.conversationId);
          actions.appendChild(stopBtn);
        }
        card.append(dot, info, actions);
        cards.push(card);
      }
    }

    if (!cards.length) {
      const empty = document.createElement('div');
      empty.className = 'rp-empty';
      empty.textContent = loading ? 'Checking active processes...' : `No active ${activeTab}.`;
      list.replaceChildren(empty);
    } else {
      list.replaceChildren(...cards);
    }
  }

  function render() {
    applyPaletteVars();
    renderButton();
    if (!shadow) return;
    const panel = shadow.querySelector('.rp-panel');
    if (!panel) return;
    panel.hidden = !open;
    if (!open) return;

    const head = shadow.querySelector('.rp-head');
    const title = document.createElement('span');
    title.className = 'rp-head-title';
    title.textContent = 'Runtime Monitor';
    const spacer = document.createElement('span');
    spacer.className = 'rp-spacer';
    const refBtn = document.createElement('button');
    refBtn.type = 'button';
    refBtn.className = 'rp-icon-btn';
    refBtn.title = 'Refresh';
    refBtn.appendChild(iconRefresh(13));
    refBtn.onclick = () => void refreshState(true);
    head.replaceChildren(iconTerminal(14), title, spacer, refBtn);

    const tabsEl = shadow.querySelector('.rp-tabs');
    const defs = [
      { id: 'terminals', label: 'Terminals', count: terminals.length },
      { id: 'sidecars', label: 'Sidecars', count: sidecars.length },
      { id: 'tasks', label: 'Tasks', count: tasks.length },
    ];
    tabsEl.replaceChildren(
      ...defs.map((d) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'rp-tab';
        b.dataset.active = String(activeTab === d.id);
        const l = document.createElement('span');
        l.textContent = d.label;
        const c = document.createElement('span');
        c.className = 'rp-cnt';
        c.textContent = String(d.count);
        b.append(l, c);
        b.onclick = () => {
          activeTab = d.id;
          render();
        };
        return b;
      })
    );

    renderList();

    const foot = shadow.querySelector('.rp-foot');
    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'rp-btn';
    reloadBtn.append(iconRefresh(13), document.createTextNode(loading ? 'Refreshing...' : 'Refresh runtime'));
    reloadBtn.onclick = () => void refreshState(true);
    foot.replaceChildren(reloadBtn);

    const stEl = shadow.querySelector('.rp-status');
    stEl.hidden = !errorText;
    stEl.textContent = errorText;

    positionPanel();
  }

  function mountButton() {
    if (!alive) return;
    const settingsEl = findSettingsButton();
    if (!settingsEl) return;
    const scs = getComputedStyle(settingsEl);
    if (!btnHost) {
      btnHost = document.createElement('div');
      btnHost.id = 'agy-runtime-panel-btn-host';
      btnHost.style.cssText = 'display:block;width:100%;margin-bottom:2px;';
      btnShadow = btnHost.attachShadow({ mode: 'open' });
      btnShadow.innerHTML = `
        <style>
          :host { all: initial; display: block; width: 100%; }
          *, *::before, *::after { box-sizing: border-box; }
          .rp-nav-btn {
            display: flex;
            align-items: center;
            width: 100%;
            border: 0;
            background: transparent;
            color: var(--rp-muted);
            font-family: var(--rp-font);
            font-size: var(--rp-btn-size, 13px);
            font-weight: var(--rp-btn-weight, 500);
            line-height: 1.3;
            padding: var(--rp-btn-pad, 6px 10px);
            min-height: var(--rp-btn-h, 30px);
            border-radius: var(--rp-btn-rad, 6px);
            gap: 8px;
            cursor: pointer;
            text-align: left;
            transition: background .12s ease, color .12s ease;
            overflow: hidden;
          }
          .rp-nav-btn:hover, .rp-nav-btn[data-open="true"] {
            background: color-mix(in srgb, var(--rp-fg) 8%, transparent);
            color: var(--rp-fg);
          }
          .rp-nav-ico { display: inline-flex; align-items: center; flex-shrink: 0; }
          .rp-nav-ico svg { opacity: 0.9; }
          .rp-nav-label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .rp-nav-pill {
            margin-left: auto;
            font-size: 10.5px;
            color: var(--rp-muted);
            opacity: 0.8;
            font-variant-numeric: tabular-nums;
          }
        </style>
        <button class="rp-nav-btn" type="button" aria-expanded="false">
          <span class="rp-nav-ico"></span>
          <span class="rp-nav-label">Runtime</span>
          <span class="rp-nav-pill">0</span>
        </button>
      `;
      btnShadow.querySelector('.rp-nav-ico').appendChild(iconTerminal(15));
      btnShadow.querySelector('.rp-nav-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        togglePanel();
      });
    }

    btnHost.style.setProperty('--rp-btn-size', scs.fontSize || '13px');
    btnHost.style.setProperty('--rp-btn-weight', scs.fontWeight || '500');
    btnHost.style.setProperty('--rp-btn-pad', scs.padding || '6px 10px');
    btnHost.style.setProperty('--rp-btn-h', scs.height && parseFloat(scs.height) >= 24 ? scs.height : '30px');
    btnHost.style.setProperty('--rp-btn-rad', scs.borderRadius || '6px');

    const parent = settingsEl.parentElement;
    if (!parent) return;
    let anchor = settingsEl;
    const pcs = getComputedStyle(parent);
    if (pcs.display.includes('flex') && pcs.flexDirection === 'row' && parent.parentElement) {
      anchor = parent;
    }
    const container = anchor.parentElement;
    if (!container) return;

    const stackOrder = [
      document.getElementById('agy-ctx-panel-btn-host'),
      document.getElementById('agy-mcp-panel-btn-host'),
      document.getElementById('agy-fast-switch-btn-host'),
      anchor,
    ];
    const targetBefore = stackOrder.find((el) => el && el.parentElement === container) || anchor;
    if (btnHost.parentElement !== container || btnHost.nextSibling !== targetBefore) {
      container.insertBefore(btnHost, targetBefore);
    }

    applyPaletteVars();
    renderButton();
  }

  function start() {
    ensurePopoverHost();
    mountButton();
    void refreshState(false);
    observer = new MutationObserver(() => {
      if (!mountTimer) {
        mountTimer = setTimeout(() => {
          mountTimer = 0;
          mountButton();
          applyPaletteVars();
        }, 160);
      }
    });
    observer.observe(document.getElementById('root') || document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-aw-theme', 'data-aw-mode'],
    });
    syncTimer = setInterval(() => void refreshState(false), open ? 3500 : 15000);
    window.addEventListener('resize', () => {
      positionPanel();
      renderButton();
    });
    document.addEventListener('pointerdown', (e) => {
      if (!open) return;
      const path = e.composedPath();
      if (path.includes(host) || path.includes(btnHost)) return;
      togglePanel(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && open) {
        e.preventDefault();
        togglePanel(false);
      }
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
// END LOCAL RUNTIME PANEL
