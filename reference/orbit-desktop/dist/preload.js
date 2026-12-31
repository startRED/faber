"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WCV_HUB_PROBE_POINT_RESPONSE_CHANNEL = exports.WCV_HUB_PROBE_POINT_CHANNEL = exports.WCV_HUB_CURSOR_HOLE_STATE_CHANNEL = exports.WCV_THREE_LAYER_STACK_ARG = void 0;
exports.isBareBrowserHoleAtDip = isBareBrowserHoleAtDip;
exports.installWcvThreeLayerHoleReporter = installWcvThreeLayerHoleReporter;
/**
 * Preload script — runs in every BrowserWindow before the page loads.
 * Exposes a minimal, secure API via contextBridge so the renderer can
 * communicate with the main-process auto-updater without nodeIntegration.
 */
const electron_1 = require("electron");
const updaterAPI = {
    onStateChanged: (callback) => {
        const handler = (_event, state) => {
            callback(state);
        };
        electron_1.ipcRenderer.on('updater:state-changed', handler);
        // Return unsubscribe function
        return () => {
            electron_1.ipcRenderer.removeListener('updater:state-changed', handler);
        };
    },
    applyUpdate: () => electron_1.ipcRenderer.invoke('updater:apply'),
    quitAndInstall: () => electron_1.ipcRenderer.invoke('updater:quit-and-install'),
    checkForUpdates: () => electron_1.ipcRenderer.invoke('updater:check-for-updates'),
    getState: () => electron_1.ipcRenderer.invoke('updater:get-state'),
};
let deviceChooserSubscriberCount = 0;
const dialogAPI = {
    showOpenDialog: () => electron_1.ipcRenderer.invoke('dialog:open-workspace'),
    showOpenMultipleFolderDialog: () => electron_1.ipcRenderer.invoke('dialog:open-workspaces'),
};
const notificationAPI = {
    send: (options) => electron_1.ipcRenderer.invoke('notification:send', options),
    openSystemPreferences: () => electron_1.ipcRenderer.invoke('notification:open-system-preferences'),
    onClicked: (callback) => {
        const handler = (_event, payload) => {
            callback(payload);
        };
        electron_1.ipcRenderer.on('notification:clicked', handler);
        return () => {
            electron_1.ipcRenderer.removeListener('notification:clicked', handler);
        };
    },
};
const storageAPI = {
    getItems: () => electron_1.ipcRenderer.invoke('storage:get-items'),
    updateItems: (changes) => electron_1.ipcRenderer.invoke('storage:update-items', changes),
    onChanged: (callback) => {
        const handler = (_event, changes) => {
            callback(changes);
        };
        electron_1.ipcRenderer.on('storage:changed', handler);
        return () => {
            electron_1.ipcRenderer.removeListener('storage:changed', handler);
        };
    },
};
const logsAPI = {
    getElectronLogs: () => electron_1.ipcRenderer.invoke('logs:electron'),
};
const extensionsAPI = {
    sendAuthorities: (authoritiesMap) => electron_1.ipcRenderer.invoke('extensions:send-authorities', authoritiesMap),
};
const deepLinkAPI = {
    onDeepLink: (callback) => {
        const handler = (_event, url) => {
            callback(url);
        };
        electron_1.ipcRenderer.on('deep-link', handler);
        return () => {
            electron_1.ipcRenderer.removeListener('deep-link', handler);
        };
    },
    getStoredDeepLink: () => electron_1.ipcRenderer.invoke('deep-link:get-stored'),
};
const agentAPI = {
    updateActiveAgentCount: (count) => electron_1.ipcRenderer.invoke('agent:update-active-count', count),
};
// Native API
// Mirrors utils.ts's WCV_THREE_LAYER_STACK_ARG: a sandboxed preload can't
// import it. Declared before `wcvBrowserAPI`, which reads it at load time.
exports.WCV_THREE_LAYER_STACK_ARG = '--orbit-wcv-three-layer-stack=1';
// Repeats customWindowControls.ts (a sandboxed preload can't import it).
const CUSTOM_WINDOW_CONTROLS_ARG = '--orbit-custom-window-controls=1';
const MAXIMIZED_CHANGED_CHANNEL = 'window:maximized-changed';
const hasCustomWindowControls = Array.isArray(process.argv) &&
    process.argv.includes(CUSTOM_WINDOW_CONTROLS_ARG);
// Repeats mcpAppViews.ts (a sandboxed preload can't import it).
const MCP_APP_VIEWS_ARG = '--orbit-mcp-app-views=1';
const MCP_APP_VIEW_CREATE_CHANNEL = 'mcp-app-view:create';
const hasMcpAppViews = Array.isArray(process.argv) && process.argv.includes(MCP_APP_VIEWS_ARG);
function subscribeIpcChannel(channel, callback) {
    const handler = (_event, payload) => {
        callback(payload);
    };
    electron_1.ipcRenderer.on(channel, handler);
    return () => {
        electron_1.ipcRenderer.removeListener(channel, handler);
    };
}
const wcvBrowserAPI = {
    isThreeLayerStack: Array.isArray(process.argv) &&
        process.argv.includes(exports.WCV_THREE_LAYER_STACK_ARG),
    acquire: (req) => electron_1.ipcRenderer.invoke('wcv:acquire', req),
    show: (tabKey, boundsCss, options) => options !== undefined
        ? electron_1.ipcRenderer.invoke('wcv:show', tabKey, boundsCss, options)
        : electron_1.ipcRenderer.invoke('wcv:show', tabKey, boundsCss),
    hide: (tabKey) => electron_1.ipcRenderer.invoke('wcv:hide', tabKey),
    setBounds: (tabKey, boundsCss, options) => {
        if (options !== undefined) {
            electron_1.ipcRenderer.send('wcv:set-bounds-sync', tabKey, boundsCss, options);
        }
        else {
            electron_1.ipcRenderer.send('wcv:set-bounds-sync', tabKey, boundsCss);
        }
        return Promise.resolve();
    },
    setThemeColor: (color) => electron_1.ipcRenderer.invoke('wcv:set-theme-color', color),
    setPinned: (tabKey, pinned) => electron_1.ipcRenderer.invoke('wcv:set-pinned', tabKey, pinned),
    setAgentControlling: (tabKey, active) => electron_1.ipcRenderer.invoke('wcv:set-agent-controlling', tabKey, active),
    setOverlayActive: (tabKey, active) => electron_1.ipcRenderer.invoke('wcv:set-overlay-active', tabKey, active),
    setPortalOverlayOpen: (open) => electron_1.ipcRenderer.invoke('wcv:set-portal-overlay-open', open),
    elevate: (tabKey, reason, focusBrowser) => electron_1.ipcRenderer.invoke('wcv:elevate', tabKey, reason, focusBrowser),
    setDragOver: (tabKey, active) => electron_1.ipcRenderer.invoke('wcv:set-drag-over', tabKey, active),
    demote: (tabKey, reason) => electron_1.ipcRenderer.invoke('wcv:demote', tabKey, reason),
    find: (tabKey, text, options, token) => electron_1.ipcRenderer.invoke('wcv:find', tabKey, text, options, token),
    stopFind: (tabKey, action) => electron_1.ipcRenderer.invoke('wcv:stop-find', tabKey, action),
    focusHub: (tabKey) => electron_1.ipcRenderer.invoke('wcv:focus-hub', tabKey),
    navigate: (tabKey, url) => electron_1.ipcRenderer.invoke('wcv:navigate', tabKey, url),
    control: (tabKey, action) => electron_1.ipcRenderer.invoke('wcv:control', tabKey, action),
    sendMouse: (tabKey, params, coordSpace) => coordSpace !== undefined
        ? electron_1.ipcRenderer.invoke('wcv:send-mouse', tabKey, params, coordSpace)
        : electron_1.ipcRenderer.invoke('wcv:send-mouse', tabKey, params),
    sendKey: (tabKey, params) => electron_1.ipcRenderer.invoke('wcv:send-key', tabKey, params),
    insertText: (tabKey, text) => electron_1.ipcRenderer.invoke('wcv:insert-text', tabKey, text),
    setViewportSize: (tabKey, size) => electron_1.ipcRenderer.invoke('wcv:set-viewport-size', tabKey, size),
    capturePage: (tabKey) => electron_1.ipcRenderer.invoke('wcv:capture-page', tabKey),
    dispose: (tabKey) => electron_1.ipcRenderer.invoke('wcv:dispose', tabKey),
    onGuestEvent: (cb) => subscribeIpcChannel('wcv:guest-event', cb),
    onZOrderChanged: (cb) => subscribeIpcChannel('wcv:z-order-changed', cb),
    onShortcutForwarded: (cb) => subscribeIpcChannel('wcv:shortcut-forwarded', cb),
    onCursorChanged: (cb) => subscribeIpcChannel('wcv:cursor-changed', cb),
    pushCursorState: (k, s) => electron_1.ipcRenderer.invoke('wcv:push-cursor-state', k, s),
    onRemoteControlCommand: (cb) => subscribeIpcChannel('wcv:remote-control-command', cb),
    ackRemoteControlCommand: (a) => electron_1.ipcRenderer.invoke('wcv:remote-control-command-ack', a),
    reclaimRemoteControl: (k, opts) => opts !== undefined
        ? electron_1.ipcRenderer.invoke('wcv:reclaim-remote-control', k, opts)
        : electron_1.ipcRenderer.invoke('wcv:reclaim-remote-control', k),
};
let promptRequestSubscriberCount = 0;
const electronNativeAPI = {
    getZoomLevel: () => electron_1.webFrame.getZoomFactor(),
    getPathForFile: (file) => electron_1.webUtils.getPathForFile(file),
    setTitleBarOverlay: (options) => electron_1.ipcRenderer.invoke('window:set-title-bar-overlay', options),
    minimize: () => electron_1.ipcRenderer.invoke('window:minimize'),
    maximize: () => electron_1.ipcRenderer.invoke('window:maximize'),
    unmaximize: () => electron_1.ipcRenderer.invoke('window:unmaximize'),
    isMaximized: () => electron_1.ipcRenderer.invoke('window:is-maximized'),
    ...(hasCustomWindowControls ? { customWindowControls: true } : {}),
    ...(hasMcpAppViews
        ? {
            mcpAppViews: {
                create: (request) => electron_1.ipcRenderer.invoke(MCP_APP_VIEW_CREATE_CHANNEL, request),
            },
        }
        : {}),
    onMaximizedChange: (callback) => subscribeIpcChannel(MAXIMIZED_CHANGED_CHANNEL, (isMaximized) => callback(isMaximized === true)),
    close: () => electron_1.ipcRenderer.invoke('window:close'),
    toggleDevTools: () => electron_1.ipcRenderer.invoke('window:toggle-devtools'),
    zoomIn: () => {
        void electron_1.ipcRenderer.invoke('window:zoom-in');
    },
    zoomOut: () => {
        void electron_1.ipcRenderer.invoke('window:zoom-out');
    },
    resetZoom: () => {
        void electron_1.ipcRenderer.invoke('window:reset-zoom');
    },
    openExternal: (url) => electron_1.ipcRenderer.invoke('shell:open-external', url),
    relaunchApp: () => electron_1.ipcRenderer.invoke('app:relaunch'),
    revealInFilePicker: (path) => electron_1.ipcRenderer.invoke('shell:reveal-in-file-picker', path),
    onWebviewDeviceChooserEvent: (callback) => {
        if (++deviceChooserSubscriberCount === 1) {
            electron_1.ipcRenderer.send('webview:device-chooser-subscriber-state', true);
        }
        const unsubscribe = subscribeIpcChannel('webview:device-chooser-event', callback);
        let active = true;
        return () => {
            if (!active) {
                return;
            }
            active = false;
            unsubscribe();
            if (--deviceChooserSubscriberCount === 0) {
                electron_1.ipcRenderer.send('webview:device-chooser-subscriber-state', false);
            }
        };
    },
    respondWebviewDeviceChooser: (requestId, resolution) => electron_1.ipcRenderer.invoke('webview:device-chooser-response', requestId, resolution),
    getWebviewMemoryUsage: (webContentsIds) => electron_1.ipcRenderer.invoke('webview:get-memory-usage', webContentsIds),
    getDefaultDownloadDirectory: () => electron_1.ipcRenderer.invoke('dialog:get-default-download-dir'),
    showContextMenu: (items) => electron_1.ipcRenderer.invoke('window:show-context-menu', items),
    closeContextMenu: () => electron_1.ipcRenderer.invoke('window:close-context-menu'),
    executeJavaScriptInIsolatedWorld: (wcId, worldId, code) => electron_1.ipcRenderer.invoke('webview:execute-js-isolated-world', wcId, worldId, code),
    scriptJailProtocol: 2,
    listWebviewFrames: (wcId, options) => electron_1.ipcRenderer.invoke('webview:list-frames', wcId, options),
    executeJavaScriptInFrameIsolatedWorld: (wcId, frameId, code, expectedOrigin, options) => electron_1.ipcRenderer.invoke('webview:execute-js-frame-isolated-world', wcId, frameId, code, expectedOrigin, options),
    runScriptInJail: (req) => electron_1.ipcRenderer.invoke('script-jail:run', req),
    abortScriptJail: (jailId) => electron_1.ipcRenderer.invoke('script-jail:abort', jailId),
    warmScriptJail: () => electron_1.ipcRenderer.invoke('script-jail:warm'),
    subscribeWebviewSecurityState: (webContentsId, callback) => {
        // The push channel and the initial fetch can race; `seq` orders them.
        let latestSeq = 0;
        let subscribed = true;
        const deliver = (state) => {
            if (!subscribed ||
                !state ||
                state.webContentsId !== webContentsId ||
                state.seq <= latestSeq) {
                return;
            }
            latestSeq = state.seq;
            callback(state);
        };
        const handler = (_event, state) => {
            deliver(state);
        };
        electron_1.ipcRenderer.on('webview:security-state-changed', handler);
        void electron_1.ipcRenderer
            .invoke('webview:get-security-state', webContentsId)
            .then(deliver, () => undefined);
        return () => {
            subscribed = false;
            electron_1.ipcRenderer.removeListener('webview:security-state-changed', handler);
        };
    },
    allowWebviewCertificate: (webContentsId, url) => electron_1.ipcRenderer.invoke('webview:allow-certificate', webContentsId, url),
    clearWebviewSiteData: (webContentsId, origin) => electron_1.ipcRenderer.invoke('webview:clear-site-data', webContentsId, origin),
    listChromeProfiles: () => electron_1.ipcRenderer.invoke('list-chrome-profiles'),
    listChromeCookieSites: (profileId) => electron_1.ipcRenderer.invoke('list-chrome-cookie-sites', profileId),
    importChromeCookiesForSite: (partition, profileId, site) => electron_1.ipcRenderer.invoke('import-chrome-cookies-for-site', partition, profileId, site),
    listWebviewCookieSites: (partition) => electron_1.ipcRenderer.invoke('webview:list-cookie-sites', partition),
    clearWebviewCookiesForSite: (partition, site) => electron_1.ipcRenderer.invoke('webview:clear-cookies-for-site', partition, site),
    clearAllWebviewData: (partition) => electron_1.ipcRenderer.invoke('webview:clear-all-data', partition),
    onWebviewOpenNewTab: (callback) => {
        const handler = (_event, url, webContentsId) => {
            callback(url, webContentsId);
        };
        electron_1.ipcRenderer.on('webview:open-new-tab', handler);
        return () => {
            electron_1.ipcRenderer.removeListener('webview:open-new-tab', handler);
        };
    },
    setWebviewDownloadDirectory: (webContentsId, downloadDir) => electron_1.ipcRenderer.invoke('webview:set-download-dir', webContentsId, downloadDir),
    setWebviewAgentControlled: (webContentsId, active) => electron_1.ipcRenderer.invoke('webview:set-agent-controlled', webContentsId, active),
    openWebviewDownload: (downloadId) => electron_1.ipcRenderer.invoke('webview:open-download', downloadId),
    showWebviewDownloadInFolder: (downloadId) => electron_1.ipcRenderer.invoke('webview:show-download-in-folder', downloadId),
    cancelWebviewDownload: (downloadId) => electron_1.ipcRenderer.invoke('webview:cancel-download', downloadId),
    resolveWebviewDownload: (downloadId, approve) => electron_1.ipcRenderer.invoke('webview:resolve-download', downloadId, approve),
    downloadWebviewImage: (webContentsId, url) => electron_1.ipcRenderer.invoke('webview:download-image', webContentsId, url),
    selectDownloadDirectory: (defaultPath) => electron_1.ipcRenderer.invoke('dialog:select-download-dir', defaultPath),
    onWebviewFaviconUpdated: (callback) => {
        const handler = (_event, payload) => {
            callback(payload);
        };
        electron_1.ipcRenderer.on('webview:favicon-updated', handler);
        return () => {
            electron_1.ipcRenderer.removeListener('webview:favicon-updated', handler);
        };
    },
    onWebviewDownloadProgress: (callback) => {
        const handler = (_event, payload) => {
            callback(payload);
        };
        electron_1.ipcRenderer.on('webview:download-progress', handler);
        return () => {
            electron_1.ipcRenderer.removeListener('webview:download-progress', handler);
        };
    },
    setWebviewDialogPolicy: (webContentsId, policy) => electron_1.ipcRenderer.invoke('webview:set-dialog-policy', webContentsId, policy),
    handleWebviewDialog: (webContentsId, decision) => electron_1.ipcRenderer.invoke('webview:handle-javascript-dialog', webContentsId, decision),
    onWebviewDialogOpening: (callback) => subscribeIpcChannel('webview:javascript-dialog-opening', callback),
    getWebviewNetworkRequests: (webContentsId) => electron_1.ipcRenderer.invoke('webview:get-network-requests', webContentsId),
    clearWebviewNetworkRequests: (webContentsId) => electron_1.ipcRenderer.invoke('webview:clear-network-requests', webContentsId),
    onWebviewNetworkRequest: (callback) => subscribeIpcChannel('webview:network-request-updated', callback),
    onWebviewPromptRequest: (callback) => {
        promptRequestSubscriberCount += 1;
        if (promptRequestSubscriberCount === 1) {
            electron_1.ipcRenderer.send('webview:prompt-subscriber-state', true);
        }
        const unsubscribe = subscribeIpcChannel('webview:prompt-request', callback);
        let active = true;
        return () => {
            if (!active) {
                return;
            }
            active = false;
            unsubscribe();
            promptRequestSubscriberCount = Math.max(0, promptRequestSubscriberCount - 1);
            if (promptRequestSubscriberCount === 0) {
                electron_1.ipcRenderer.send('webview:prompt-subscriber-state', false);
            }
        };
    },
    respondWebviewPrompt: (promptId, value) => electron_1.ipcRenderer.invoke('webview:prompt-response', promptId, value),
    setWebviewFileChooserPolicy: (webContentsId, policy) => electron_1.ipcRenderer.invoke('webview:set-file-chooser-policy', webContentsId, policy),
    handleWebviewFileChooser: (webContentsId, decision) => electron_1.ipcRenderer.invoke('webview:handle-file-chooser', webContentsId, decision),
    setWebviewInputFiles: (webContentsId, request) => electron_1.ipcRenderer.invoke('webview:set-input-files', webContentsId, request),
    resolveWebviewUploadFiles: (request) => electron_1.ipcRenderer.invoke('webview:resolve-upload-files', request),
    onWebviewFileChooserOpened: (callback) => subscribeIpcChannel('webview:file-chooser-opened', callback),
    setWebviewWebMcpEnabled: (enabled) => electron_1.ipcRenderer.invoke('webview:webmcp-set-enabled', enabled),
    listWebviewWebMcpTools: (webContentsId, origin) => electron_1.ipcRenderer.invoke('webview:webmcp-list-tools', webContentsId, origin),
    callWebviewWebMcpTool: (webContentsId, origin, params) => electron_1.ipcRenderer.invoke('webview:webmcp-call-tool', webContentsId, origin, params),
    cancelWebviewWebMcpToolCall: (webContentsId, callId) => electron_1.ipcRenderer.invoke('webview:webmcp-cancel-tool-call', webContentsId, callId),
    wcvBrowser: wcvBrowserAPI,
    actuatorProxy: {
        unary: (path, body, headers) => electron_1.ipcRenderer.invoke('actuator:unary', path, body, headers),
        startStream: (streamId, path, body, headers) => {
            electron_1.ipcRenderer.send('actuator:stream-start', streamId, path, body, headers);
        },
        cancelStream: (streamId) => {
            electron_1.ipcRenderer.send('actuator:stream-cancel', streamId);
        },
        onStreamEvent: (callback) => subscribeIpcChannel('actuator:stream-event', callback),
    },
};
// SSH windows (a switch in additionalArguments): the LS and its paths are
// remote, so laptop file APIs are hidden and the toolkit uses remote ones.
const BACKEND_SWITCH = '--orbit-backend=';
const isRemoteWindow = process.argv
    .find((a) => a.startsWith(BACKEND_SWITCH))
    ?.slice(BACKEND_SWITCH.length) === 'ssh';
// SSH windows have no script jail.
if (!isRemoteWindow) {
    electron_1.ipcRenderer.on('orbit-script-jail:port', (event, payload) => {
        window.postMessage({
            type: 'orbit-script-jail-port',
            jailId: payload?.jailId,
        }, '*', event.ports);
    });
}
const ideAPI = {
    isInstalled: () => electron_1.ipcRenderer.invoke('ide:is-installed'),
};
const wslAPI = {
    getState: () => electron_1.ipcRenderer.invoke('wsl:get-state'),
    connect: (distro) => electron_1.ipcRenderer.invoke('wsl:connect', distro),
};
const desktopMicAPI = {
    getAccessStatus: () => electron_1.ipcRenderer.invoke('mic:get-access-status'),
    requestAccess: () => electron_1.ipcRenderer.invoke('mic:request-access'),
    openSystemPreferences: () => electron_1.ipcRenderer.invoke('mic:open-system-preferences'),
};
function createLocalSshRemoteAPI() {
    const progressCallbacks = new Map();
    // A random start: a connect from before a reload can't match a new call.
    let lastRequestId = Math.floor(Math.random() * 2 ** 30);
    electron_1.ipcRenderer.on('ssh:progress', (_event, progress) => {
        const callback = typeof progress?.requestId === 'number'
            ? progressCallbacks.get(progress.requestId)
            : undefined;
        if (callback && typeof progress?.message === 'string') {
            try {
                callback(progress.message);
            }
            catch {
                // The page's callback failed; the connect goes on.
            }
        }
    });
    return {
        kind: 'local',
        getState: () => electron_1.ipcRenderer.invoke('ssh:get-state'),
        listHosts: (options) => electron_1.ipcRenderer.invoke('ssh:list-hosts', { configFile: options?.configFile }),
        chooseConfigFile: () => electron_1.ipcRenderer.invoke('ssh:choose-config-file'),
        // Only these fields cross, as plain values.
        forgetRecentHost: (entry) => electron_1.ipcRenderer.invoke('ssh:forget-recent-host', {
            host: entry?.host,
            configFile: entry?.configFile,
        }),
        connect: async (host, options) => {
            const requestId = ++lastRequestId;
            const onProgress = options?.onProgress;
            if (typeof onProgress === 'function') {
                progressCallbacks.set(requestId, onProgress);
            }
            try {
                return await electron_1.ipcRenderer.invoke('ssh:connect', host, {
                    requestId,
                    intent: options?.intent,
                    configFile: options?.configFile,
                });
            }
            catch {
                // The main process refused the call: still a result, not a rejection.
                return {
                    ok: false,
                    code: 'UNKNOWN',
                    message: "Couldn't connect to the SSH host. See the app log.",
                };
            }
            finally {
                progressCallbacks.delete(requestId);
            }
        },
    };
}
function createRemoteSshRemoteAPI() {
    const intentCallbacks = new Set();
    const takeIntent = async () => {
        let intent;
        try {
            intent = await electron_1.ipcRenderer.invoke('ssh:take-intent');
        }
        catch {
            // The page is going away, or its window is no longer an SSH window.
            return;
        }
        if (intent !== 'newProject') {
            return;
        }
        for (const callback of [...intentCallbacks]) {
            try {
                callback(intent);
            }
            catch {
                // The page's callback failed.
            }
        }
    };
    electron_1.ipcRenderer.on('ssh:intent', () => {
        if (intentCallbacks.size > 0) {
            void takeIntent();
        }
    });
    return {
        kind: 'ssh',
        getState: () => electron_1.ipcRenderer.invoke('ssh:get-state'),
        stopServer: () => electron_1.ipcRenderer.invoke('ssh:stop-server'),
        onIntent: (callback) => {
            if (typeof callback !== 'function') {
                return () => { };
            }
            intentCallbacks.add(callback);
            void takeIntent();
            return () => {
                intentCallbacks.delete(callback);
            };
        },
        openLocalWindow: async () => {
            try {
                await electron_1.ipcRenderer.invoke('ssh:open-local-window');
            }
            catch {
                // Refused, e.g. while this window isn't focused.
            }
        },
    };
}
const OPEN_FINISHED_APP_REFUSALS = [
    'unavailable',
    'invalid_request',
    'not_controlled',
    'denied',
    'screen_locked',
    'not_running',
    'no_user_activation',
];
const FINAL_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const MAX_FINAL_IMAGE_DATA_URL_LEN = Math.ceil((2 * 1024 * 1024) / 3) * 4 + 32;
const MAX_PRELOAD_FINAL_APPS = 8;
function finalScreenshotOf(v) {
    if (!v || typeof v !== 'object') {
        return undefined;
    }
    const o = v;
    const rootConversationId = o['rootConversationId'];
    const actorId = o['actorId'];
    const bundleId = o['bundleId'];
    const appName = o['appName'];
    const outcome = o['outcome'];
    const imageDataUrl = o['imageDataUrl'];
    const widthPx = o['widthPx'];
    const heightPx = o['heightPx'];
    const finishedAtMs = o['finishedAtMs'];
    if (typeof rootConversationId !== 'string' ||
        rootConversationId === '*' ||
        rootConversationId.length === 0 ||
        rootConversationId.length > 256 ||
        typeof actorId !== 'string' ||
        actorId.length === 0 ||
        actorId.length > 128 ||
        typeof bundleId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(bundleId) ||
        typeof appName !== 'string' ||
        appName.length === 0 ||
        appName.length > 256 ||
        (outcome !== 'completed' &&
            outcome !== 'stopped' &&
            outcome !== 'takeover') ||
        typeof imageDataUrl !== 'string' ||
        imageDataUrl.length === 0 ||
        imageDataUrl.length > MAX_FINAL_IMAGE_DATA_URL_LEN ||
        !FINAL_IMAGE_DATA_URL_RE.test(imageDataUrl) ||
        typeof widthPx !== 'number' ||
        !Number.isInteger(widthPx) ||
        widthPx <= 0 ||
        typeof heightPx !== 'number' ||
        !Number.isInteger(heightPx) ||
        heightPx <= 0 ||
        typeof finishedAtMs !== 'number' ||
        !Number.isFinite(finishedAtMs) ||
        finishedAtMs < 0) {
        return undefined;
    }
    const shot = {
        rootConversationId,
        actorId,
        bundleId,
        appName,
        outcome,
        imageDataUrl,
        widthPx,
        heightPx,
        finishedAtMs,
    };
    if (typeof o['windowTitle'] === 'string' &&
        o['windowTitle'].length > 0 &&
        o['windowTitle'].length <= 256) {
        shot.windowTitle = o['windowTitle'];
    }
    if (typeof o['windowId'] === 'number' &&
        Number.isInteger(o['windowId']) &&
        o['windowId'] > 0) {
        shot.windowId = o['windowId'];
    }
    return shot;
}
function finalScreenshotsOf(v) {
    if (!Array.isArray(v)) {
        return [];
    }
    const out = [];
    for (const item of v) {
        if (out.length >= MAX_PRELOAD_FINAL_APPS) {
            break;
        }
        const shot = finalScreenshotOf(item);
        if (shot) {
            out.push(shot);
        }
    }
    return out;
}
function finalScreenshotsUpdateOf(v) {
    if (!v || typeof v !== 'object') {
        return undefined;
    }
    const o = v;
    const rootConversationId = o['rootConversationId'];
    if (typeof rootConversationId !== 'string' ||
        rootConversationId.length === 0 ||
        rootConversationId.length > 256) {
        return undefined;
    }
    const isGlobal = rootConversationId === '*';
    const update = {
        rootConversationId,
        screenshots: isGlobal
            ? []
            : finalScreenshotsOf(o['screenshots']).filter((s) => s.rootConversationId === rootConversationId),
    };
    const suppressedLower = new Set();
    if (Array.isArray(o['suppressedBundleIds'])) {
        const rawSuppressed = o['suppressedBundleIds'];
        for (let i = 0; i < Math.min(rawSuppressed.length, 256); i++) {
            const entry = rawSuppressed[i];
            if (typeof entry === 'string') {
                suppressedLower.add(entry.toLowerCase());
            }
        }
        const ids = rawSuppressed
            .slice(0, 256)
            .filter((x) => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(x))
            .slice(0, 32);
        if (ids.length > 0) {
            update.suppressedBundleIds = ids;
        }
    }
    const rawRevision = o['policyRevision'];
    const validRevision = typeof rawRevision === 'number' &&
        Number.isSafeInteger(rawRevision) &&
        rawRevision > 0
        ? rawRevision
        : undefined;
    const hasInvalidRevision = rawRevision !== undefined && validRevision === undefined;
    if (isGlobal && validRevision !== undefined) {
        update.policyRevision = validRevision;
    }
    if (isGlobal &&
        o['purgeAll'] !== true &&
        !hasInvalidRevision &&
        Array.isArray(o['allowedBundleIds'])) {
        const ids = o['allowedBundleIds']
            .slice(0, 32)
            .filter((x) => typeof x === 'string' &&
            /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(x) &&
            !suppressedLower.has(x.toLowerCase()));
        if (ids.length > 0) {
            update.allowedBundleIds = ids;
        }
    }
    if (o['purgeAll'] === true) {
        update.purgeAll = true;
    }
    return update;
}
function openFinishedAppResultOf(v) {
    const o = (v && typeof v === 'object' ? v : {});
    if (o['ok'] === true) {
        return { ok: true };
    }
    return {
        ok: false,
        reason: OPEN_FINISHED_APP_REFUSALS.find((x) => x === o['reason']) ??
            'unavailable',
    };
}
const STOP_ALL_SOURCES = ['tray', 'shortcut', 'viewer', 'pane'];
function stopAllEventOf(v) {
    if (!v || typeof v !== 'object') {
        return undefined;
    }
    const o = v;
    const n = o['stoppedAgents'];
    const src = STOP_ALL_SOURCES.find((s) => s === o['source']);
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || !src) {
        return undefined;
    }
    return { stoppedAgents: n, source: src };
}
const PRELOAD_BROWSER_DENIED_CHANNEL = 'computer-preview:browser-denied';
const PRELOAD_BROWSER_DENIED_KEYS = new Set([
    'rootConversationId',
    'cascadeId',
    'browserName',
    'bundleId',
]);
const PRELOAD_BROWSER_DENIED_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const PRELOAD_BROWSER_DENIED_BUNDLE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,253}\*?$/;
const PRELOAD_BROWSER_DENIED_MAX_NAME = 64;
const PRELOAD_BROWSER_DENIED_MAX_BUNDLE = 256;
const PRELOAD_BROWSER_DENIED_CONTROL_RE = 
// eslint-disable-next-line no-control-regex
/[\u0000-\u001F\u007F-\u009F\u2028\u2029\p{Cf}]/gu;
function stripPreloadLoneSurrogates(input) {
    let out = '';
    for (let i = 0; i < input.length; i++) {
        const code = input.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
            const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
            if (next >= 0xdc00 && next <= 0xdfff) {
                out += input[i] + input[i + 1];
                i += 1;
            }
            continue;
        }
        if (code >= 0xdc00 && code <= 0xdfff) {
            continue;
        }
        out += input[i];
    }
    return out;
}
function browserDeniedEventOf(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return undefined;
    }
    const proto = Object.getPrototypeOf(raw);
    if (proto !== Object.prototype && proto !== null) {
        return undefined;
    }
    const record = raw;
    const keys = Object.keys(record);
    if (keys.length !== PRELOAD_BROWSER_DENIED_KEYS.size) {
        return undefined;
    }
    for (const key of keys) {
        if (!PRELOAD_BROWSER_DENIED_KEYS.has(key)) {
            return undefined;
        }
    }
    const rootConversationId = record['rootConversationId'];
    const cascadeId = record['cascadeId'];
    const rawBrowserName = record['browserName'];
    const bundleId = record['bundleId'];
    if (typeof rootConversationId !== 'string' ||
        typeof cascadeId !== 'string' ||
        typeof rawBrowserName !== 'string' ||
        typeof bundleId !== 'string') {
        return undefined;
    }
    if (!PRELOAD_BROWSER_DENIED_ID_RE.test(rootConversationId) ||
        !PRELOAD_BROWSER_DENIED_ID_RE.test(cascadeId)) {
        return undefined;
    }
    if (rawBrowserName.length === 0 ||
        rawBrowserName.length > PRELOAD_BROWSER_DENIED_MAX_NAME) {
        return undefined;
    }
    const browserName = stripPreloadLoneSurrogates(rawBrowserName)
        .replace(PRELOAD_BROWSER_DENIED_CONTROL_RE, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (browserName.length === 0 ||
        browserName.length > PRELOAD_BROWSER_DENIED_MAX_NAME) {
        return undefined;
    }
    if (bundleId.length === 0 ||
        bundleId.length > PRELOAD_BROWSER_DENIED_MAX_BUNDLE ||
        !PRELOAD_BROWSER_DENIED_BUNDLE_RE.test(bundleId)) {
        return undefined;
    }
    return { rootConversationId, cascadeId, browserName, bundleId };
}
function actorIdsOf(v) {
    return Array.isArray(v)
        ? v.filter((x) => typeof x === 'string').slice(0, 32)
        : [];
}
function activeAgentScopesOf(v) {
    if (!Array.isArray(v)) {
        return [];
    }
    const out = [];
    for (const item of v) {
        if (out.length >= 32) {
            break;
        }
        if (!item || typeof item !== 'object') {
            continue;
        }
        const { actorId, rootConversationId } = item;
        if (typeof actorId === 'string' && typeof rootConversationId === 'string') {
            out.push({ actorId, rootConversationId });
        }
    }
    return out;
}
function permissionsOf(v) {
    const o = (v && typeof v === 'object' ? v : {});
    return {
        accessibility: o['accessibility'] === true,
        screenRecording: o['screenRecording'] === true,
        screenRecordingNeedsRelaunch: o['screenRecordingNeedsRelaunch'] === true,
        // One of the two known names; anything else reads as the old one.
        accessibilityPaneName: o['accessibilityPaneName'] === 'Device Control and Data Access'
            ? 'Device Control and Data Access'
            : 'Accessibility',
    };
}
const PANE_REGISTRATIONS = [
    'prompted',
    'already-granted',
    'skipped',
    'failed',
];
function openSettingsResultOf(v) {
    const o = (v && typeof v === 'object' ? v : {});
    const r = PANE_REGISTRATIONS.find((x) => x === o['registered']);
    const name = o['appName'];
    return {
        registered: r ?? 'failed',
        promptedThisSession: o['promptedThisSession'] === true,
        guide: o['guide'] === 'shown' ? 'shown' : 'unavailable',
        appName: typeof name === 'string' ? name.slice(0, 256) : '',
    };
}
/**
 * Truncates `v` to at most `max` Unicode code points, replacing the last kept
 * code point with U+2026 when truncated. Kept inline because sandboxed preload
 * cannot use relative runtime imports; matches `capStr` in
 * `src/computer/desktopHelperDriver.ts` without splitting surrogate pairs or
 * allocating an array over the full string.
 */
function capCodePoints(v, max) {
    if (max <= 0) {
        return '';
    }
    if (v.length <= max) {
        return v;
    }
    let count = 0;
    let end = 0;
    for (const ch of v) {
        if (count === max) {
            return `${v.slice(0, end)}\u2026`;
        }
        if (count < max - 1) {
            end += ch.length;
        }
        count++;
    }
    return v;
}
/** P0-1B: a parked confirmation from main, only its known fields. */
function parkedConfirmationOf(v) {
    if (!v || typeof v !== 'object') {
        return null;
    }
    const o = v;
    const s = (k, max = 500) => typeof k === 'string' ? capCodePoints(k, max) : '';
    const sn = (k, max = 500) => typeof k === 'string' && k ? capCodePoints(k, max) || null : null;
    const el = (o['element'] && typeof o['element'] === 'object' ? o['element'] : {});
    return {
        category: s(o['category'], 16),
        source: o['source'] === 'layer2' ? 'layer2' : 'layer1',
        ruleId: s(o['ruleId'], 64),
        appName: s(o['appName'], 120),
        bundleId: s(o['bundleId'], 255),
        windowTitle: s(o['windowTitle'], 120),
        element: {
            role: s(el['role'], 40),
            subrole: s(el['subrole'], 40),
            label: s(el['label'], 120),
        },
        method: s(o['method'], 64),
        textToSend: sn(o['textToSend']),
        recipient: sn(o['recipient'], 120),
        host: sn(o['host'], 120),
        secureField: o['secureField'] === true,
        agentSays: null,
        expiresAtMs: typeof o['expiresAtMs'] === 'number' ? o['expiresAtMs'] : 0,
        canApprove: o['canApprove'] === true && o['secureField'] !== true,
    };
}
const CONFIRM_REFUSALS = [
    'unavailable',
    'not_shown',
    'too_soon',
    'not_focused',
    'no_user_activation',
    'cannot_approve',
    'already_decided',
];
/** P0-1B: main's answer to confirmParkedOp. */
function confirmResultOf(v) {
    const o = (v && typeof v === 'object' ? v : {});
    if (o['ok'] === true) {
        return { ok: true };
    }
    const r = CONFIRM_REFUSALS.find((x) => x === o['reason']);
    return { ok: false, reason: r ?? 'unavailable' };
}
/** A real user gesture in this frame (transient user activation). */
function userActivated() {
    const a = globalThis.navigator?.userActivation;
    return a?.isActive === true;
}
const OK_REASONS = [
    'invalid',
    'denied',
    'never_always',
    'unavailable',
    'full',
    'not_focused',
    'no_user_activation',
    'cannot_always',
];
const CONSENT_REFUSALS = [
    'unavailable',
    'not_shown',
    'too_soon',
    'not_focused',
    'no_user_activation',
    'cannot_always',
    'denied',
];
// Kept inline (no relative runtime imports) because preload runs sandboxed;
// mirrors src/computer/appIconFormat.ts and AUIT's MAX_APP_ICON_DATA_URL_LENGTH.
const MAX_APP_ICON_DATA_URL_LENGTH = 131072;
const PNG_ICON_DATA_URL_PREFIX = 'data:image/png;base64,';
const NON_BASE64_CHAR_RE = /[^A-Za-z0-9+/]/;
const APP_ICON_BUNDLE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/;
const APP_ICON_STRICT_BUNDLE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9][A-Za-z0-9_-]*)+$/;
const APP_ICON_WINDOWS_EXE_RE = /^[A-Za-z0-9][A-Za-z0-9._+ -]{0,250}\.[Ee][Xx][Ee]$/;
const MAX_APP_ICON_NAME_LENGTH = 120;
const APP_ICON_STRIP_DISPLAY_CHARS_RE = /\p{Cc}|\p{Cf}|\p{Cs}|\p{Zl}|\p{Zp}/gu;
const APP_ICON_DOT_LOOKALIKES_RE = /[\u00b7\u0387\u2022\u2027\u2219\u22c5\u30fb\uff65]/g;
const hasOwn = Object.prototype.hasOwnProperty;
function isValidAppIconBundleId(v) {
    if (typeof v !== 'string' || v.length === 0 || v.length > 255) {
        return false;
    }
    if (APP_ICON_BUNDLE_ID_RE.test(v) && APP_ICON_STRICT_BUNDLE_ID_RE.test(v)) {
        return true;
    }
    return (APP_ICON_WINDOWS_EXE_RE.test(v) &&
        v.charCodeAt(v.length - 5) !== 0x20 /* ' ' */ &&
        !v.includes('  ') &&
        !v.includes('..'));
}
/** Bounded (<= 128 KiB), strictly padded RFC-4648 PNG data URL, else null. */
function appIconDataUrlOf(v) {
    if (typeof v !== 'string' ||
        v.length > MAX_APP_ICON_DATA_URL_LENGTH ||
        !v.startsWith(PNG_ICON_DATA_URL_PREFIX)) {
        return null;
    }
    const payload = v.slice(PNG_ICON_DATA_URL_PREFIX.length);
    const len = payload.length;
    if (len === 0 || (len & 3) !== 0) {
        return null;
    }
    let bodyEnd = len;
    if (payload.charCodeAt(len - 1) === 0x3d /* '=' */) {
        bodyEnd =
            payload.charCodeAt(len - 2) === 0x3d /* '=' */ ? len - 2 : len - 1;
    }
    return NON_BASE64_CHAR_RE.test(payload.slice(0, bodyEnd)) ? null : v;
}
function appIconNameOf(v, fallback) {
    if (typeof v !== 'string') {
        return fallback;
    }
    let cleaned = v
        .normalize('NFKC')
        .replace(APP_ICON_STRIP_DISPLAY_CHARS_RE, '')
        .replace(APP_ICON_DOT_LOOKALIKES_RE, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (cleaned.length > MAX_APP_ICON_NAME_LENGTH) {
        cleaned = cleaned.slice(0, MAX_APP_ICON_NAME_LENGTH);
        const last = cleaned.charCodeAt(cleaned.length - 1);
        if (last >= 0xd800 && last <= 0xdbff) {
            cleaned = cleaned.slice(0, -1);
        }
        cleaned = cleaned.trimEnd();
    }
    return cleaned || fallback;
}
/** Main's cached app icon payload, only its own known fields and matching id. */
function appIconOf(v, requestedBundleId) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
        return null;
    }
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) {
        return null;
    }
    const o = v;
    const bundleId = hasOwn.call(o, 'bundleId') ? o['bundleId'] : undefined;
    if (!isValidAppIconBundleId(bundleId) ||
        bundleId.toLowerCase() !== requestedBundleId.toLowerCase()) {
        return null;
    }
    const iconDataUrl = appIconDataUrlOf(hasOwn.call(o, 'iconDataUrl') ? o['iconDataUrl'] : undefined);
    if (!iconDataUrl) {
        return null;
    }
    const rawName = hasOwn.call(o, 'name') ? o['name'] : undefined;
    return {
        bundleId,
        name: appIconNameOf(rawName, bundleId),
        iconDataUrl,
    };
}
/** P0-1A H2: main's consent card view, only its known fields. */
function appConsentOf(v) {
    if (!v || typeof v !== 'object') {
        return null;
    }
    const o = v;
    const tiers = ['denied', 'never_always', 'normal'];
    const tier = tiers.find((t) => t === o['tier']);
    if (typeof o['token'] !== 'string' ||
        !/^[A-Za-z0-9_-]{22}$/.test(o['token']) ||
        typeof o['bundleId'] !== 'string' ||
        !tier) {
        return null;
    }
    return {
        token: o['token'],
        bundleId: o['bundleId'].slice(0, 255),
        name: typeof o['name'] === 'string' ? o['name'].slice(0, 256) : '',
        iconDataUrl: appIconDataUrlOf(o['iconDataUrl']),
        tier,
        canAlways: o['canAlways'] === true && tier === 'normal',
        identityVerified: o['identityVerified'] === true,
    };
}
/** Main's {ok} answer, only its known fields. */
function okOf(v) {
    const o = (v && typeof v === 'object' ? v : {});
    if (o['ok'] === true) {
        return { ok: true };
    }
    const r = OK_REASONS.find((x) => x === o['reason']);
    return { ok: false, reason: r ?? 'unavailable' };
}
/** P0-1A: main's app policies, only their known fields. */
function appPoliciesOf(v) {
    const o = (v && typeof v === 'object' ? v : {});
    const statuses = ['none', 'ok', 'tampered', 'unavailable'];
    const tiers = ['denied', 'never_always', 'normal'];
    const status = statuses.find((s) => s === o['status']) ?? 'none';
    const apps = Array.isArray(o['apps']) ? o['apps'].slice(0, 64) : [];
    return {
        status,
        apps: apps.flatMap((a) => {
            const x = (a && typeof a === 'object' ? a : {});
            const policy = x['policy'] === 'always' || x['policy'] === 'never'
                ? x['policy']
                : undefined;
            if (typeof x['bundleId'] !== 'string' || !policy) {
                return [];
            }
            return [
                {
                    bundleId: x['bundleId'].slice(0, 255),
                    name: typeof x['name'] === 'string' ? x['name'].slice(0, 256) : '',
                    iconDataUrl: appIconDataUrlOf(x['iconDataUrl']),
                    policy,
                    tier: tiers.find((t) => t === x['tier']) ?? 'normal',
                    identityVerified: x['identityVerified'] === true,
                    lastUsedAt: typeof x['lastUsedAt'] === 'number' ? x['lastUsedAt'] : null,
                },
            ];
        }),
    };
}
const PREVIEW_DECODE_PROBE_TIMEOUT_MS = 500;
const PREVIEW_DECODE_PROBE_TIMEOUT = Symbol('previewDecodeProbeTimeout');
const PREVIEW_DEFAULT_PROFILE_LEVEL_RE = {
    '42e0': /(^|[\s;])(profile-level-id\s*=\s*42e0)1f\b/i,
    '42c0': /(^|[\s;])(profile-level-id\s*=\s*42c0)1f\b/i,
    '4200': /(^|[\s;])(profile-level-id\s*=\s*4200)1f\b/i,
};
const PREVIEW_MAX_TRACKED_OFFERS = 8;
const cachedPreviewReceiveLevelHex = new Map();
const previewOfferAsymmetry = new Map();
function isPreviewBaselinePrefix(v) {
    return v === '42e0' || v === '42c0' || v === '4200';
}
function isPreviewSupportedOfferLevelHex(levelHex) {
    const lvl = parseInt(levelHex, 16);
    return (lvl === 20 ||
        lvl === 21 ||
        lvl === 22 ||
        lvl === 30 ||
        lvl === 31 ||
        lvl === 32 ||
        lvl === 40 ||
        lvl === 41 ||
        lvl === 42 ||
        lvl === 50 ||
        lvl === 51 ||
        lvl === 52 ||
        lvl === 60 ||
        lvl === 61 ||
        lvl === 62);
}
function probeLocalPreviewH264LevelHex(prefix) {
    const hit = cachedPreviewReceiveLevelHex.get(prefix);
    if (hit) {
        return hit;
    }
    let sawTimeout = false;
    const probe = (async () => {
        const vd = globalThis
            .VideoDecoder;
        if ((typeof vd !== 'function' && typeof vd !== 'object') ||
            typeof vd?.isConfigSupported !== 'function') {
            return null;
        }
        const checkSupport = vd.isConfigSupported.bind(vd);
        const candidates = [
            { hex: '33', codedWidth: 2560, codedHeight: 2560 },
            { hex: '32', codedWidth: 2560, codedHeight: 1600 },
            { hex: '28', codedWidth: 1920, codedHeight: 1080 },
        ];
        for (const c of candidates) {
            let timer;
            try {
                // Attach a rejection handler before Promise.race so a late rejection
                // after timeout never becomes an unhandled rejection.
                const supportCheck = Promise.resolve()
                    .then(() => checkSupport({
                    codec: `avc1.${prefix}${c.hex}`,
                    codedWidth: c.codedWidth,
                    codedHeight: c.codedHeight,
                }))
                    .catch(() => null);
                const res = await Promise.race([
                    supportCheck,
                    new Promise((resolve) => {
                        timer = setTimeout(() => resolve(PREVIEW_DECODE_PROBE_TIMEOUT), PREVIEW_DECODE_PROBE_TIMEOUT_MS);
                    }),
                ]);
                if (res === PREVIEW_DECODE_PROBE_TIMEOUT) {
                    sawTimeout = true;
                    continue;
                }
                if (res?.supported === true) {
                    return c.hex;
                }
            }
            finally {
                if (timer !== undefined) {
                    clearTimeout(timer);
                }
            }
        }
        return null;
    })().then((hex) => {
        // Do not permanently cache cold-start GPU timeouts.
        if (sawTimeout && cachedPreviewReceiveLevelHex.get(prefix) === probe) {
            cachedPreviewReceiveLevelHex.delete(prefix);
        }
        return hex;
    });
    cachedPreviewReceiveLevelHex.set(prefix, probe);
    return probe;
}
function previewFmtpMap(params) {
    const out = new Map();
    for (const part of params.split(';')) {
        const eq = part.indexOf('=');
        if (eq > 0) {
            out.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim());
        }
    }
    return out;
}
/**
 * Maps each active offered `m=video` section (`mid:<mid>` or `idx:<i>`) to its
 * exact per-payload-type Baseline/Constrained Baseline H.264 codecs that
 * advertise `H264/90000`, `packetization-mode=1`, `level-asymmetry-allowed=1`,
 * and a supported Annex A level (`>= 2.0`).
 */
function previewOfferAsymmetryCodecs(offerSdp) {
    const sections = new Map();
    let idx = -1;
    let inVideo = false;
    let active = false;
    let mid = '';
    let mLinePts = new Set();
    let rtpmap = new Map();
    let fmtp = new Map();
    const flush = () => {
        if (!inVideo || !active) {
            return;
        }
        const eligible = new Map();
        for (const pt of mLinePts) {
            const codec = rtpmap.get(pt);
            const params = fmtp.get(pt);
            if (!codec || !/^h264\/90000(?:\s|$)/i.test(codec) || !params) {
                continue;
            }
            if (params.get('level-asymmetry-allowed') !== '1' ||
                params.get('packetization-mode') !== '1') {
                continue;
            }
            const plid = (params.get('profile-level-id') ?? '').toLowerCase();
            if (plid.length !== 6) {
                continue;
            }
            const prefix = plid.slice(0, 4);
            const levelHex = plid.slice(4, 6);
            if (isPreviewBaselinePrefix(prefix) &&
                /^[0-9a-f]{2}$/.test(levelHex) &&
                isPreviewSupportedOfferLevelHex(levelHex)) {
                eligible.set(pt, prefix);
            }
        }
        if (eligible.size > 0) {
            sections.set(mid ? `mid:${mid}` : `idx:${idx}`, eligible);
        }
    };
    for (const raw of offerSdp.split(/\r?\n/)) {
        const line = raw.trim();
        if (line.startsWith('m=')) {
            flush();
            inVideo = line.startsWith('m=video ');
            if (inVideo) {
                idx++;
                const parts = line.split(/\s+/);
                const port = Number(parts[1]);
                active = Number.isInteger(port) && port > 0;
                mid = '';
                mLinePts = new Set(parts.slice(3));
                rtpmap = new Map();
                fmtp = new Map();
            }
            continue;
        }
        if (!inVideo || !active) {
            continue;
        }
        if (line.startsWith('a=mid:')) {
            mid = line.slice('a=mid:'.length).trim();
        }
        else if (line === 'a=inactive' || line === 'a=recvonly') {
            active = false;
        }
        else if (line.startsWith('a=rtpmap:')) {
            const m = /^a=rtpmap:(\d+)\s+(.+)$/.exec(line);
            if (m) {
                rtpmap.set(m[1], rtpmap.has(m[1]) ? null : m[2].trim());
            }
        }
        else if (line.startsWith('a=fmtp:')) {
            const m = /^a=fmtp:(\d+)\s+(.+)$/.exec(line);
            if (m) {
                fmtp.set(m[1], fmtp.has(m[1]) ? null : previewFmtpMap(m[2]));
            }
        }
    }
    flush();
    return sections;
}
function parseActivePreviewAnswerSections(lines) {
    const out = [];
    let videoIdx = -1;
    let secStart = -1;
    const collect = (start, end, idx) => {
        const headerParts = lines[start].trim().split(/\s+/);
        const port = Number(headerParts[1]);
        if (!Number.isInteger(port) || port <= 0) {
            return;
        }
        let mid = '';
        const rtpmap = new Map();
        const fmtpLines = new Map();
        for (let i = start + 1; i < end; i++) {
            const t = lines[i].trim();
            if (t === 'a=inactive' || t === 'a=sendonly') {
                return;
            }
            if (t.startsWith('a=mid:')) {
                mid = t.slice('a=mid:'.length).trim();
            }
            else if (t.startsWith('a=rtpmap:')) {
                const m = /^a=rtpmap:(\d+)\s+(.+)$/.exec(t);
                if (m) {
                    rtpmap.set(m[1], rtpmap.has(m[1]) ? null : m[2].trim());
                }
            }
            else if (t.startsWith('a=fmtp:')) {
                const m = /^a=fmtp:(\d+)\s+(.+)$/.exec(t);
                if (m) {
                    fmtpLines.set(m[1], fmtpLines.has(m[1]) ? null : i);
                }
            }
        }
        out.push({
            idx,
            sec: {
                start,
                mLinePts: new Set(headerParts.slice(3)),
                mid,
                rtpmap,
                fmtpLines,
            },
        });
    };
    for (let i = 0; i < lines.length; i++) {
        const t = lines[i].trim();
        if (t.startsWith('m=')) {
            if (secStart >= 0) {
                collect(secStart, i, videoIdx);
                secStart = -1;
            }
            if (t.startsWith('m=video ')) {
                videoIdx++;
                secStart = i;
            }
        }
    }
    if (secStart >= 0) {
        collect(secStart, lines.length, videoIdx);
    }
    return out;
}
function matchingPreviewAnswerFormatLines(lines, offerSections) {
    const matches = [];
    for (const { idx, sec } of parseActivePreviewAnswerSections(lines)) {
        const offerPts = offerSections.get(sec.mid ? `mid:${sec.mid}` : `idx:${idx}`);
        if (!offerPts || offerPts.size === 0) {
            continue;
        }
        for (const [pt, lineIdx] of sec.fmtpLines) {
            if (lineIdx === null || !sec.mLinePts.has(pt)) {
                continue;
            }
            const offerPrefix = offerPts.get(pt);
            const codec = sec.rtpmap.get(pt);
            if (!offerPrefix || !codec || !/^h264\/90000(?:\s|$)/i.test(codec)) {
                continue;
            }
            const m = /^a=fmtp:(\d+)\s+(.+)$/.exec(lines[lineIdx].trim());
            if (!m || m[1] !== pt) {
                continue;
            }
            const p = previewFmtpMap(m[2]);
            const plid = (p.get('profile-level-id') ?? '').toLowerCase();
            if (p.get('level-asymmetry-allowed') === '1' &&
                p.get('packetization-mode') === '1' &&
                plid === `${offerPrefix}1f`) {
                matches.push({ lineIdx, prefix: offerPrefix });
            }
        }
    }
    return matches;
}
/**
 * Collects the distinct Baseline profile/constraint prefixes eligible for
 * exact per-PT level promotion in `answerSdp` against `offerSections`.
 */
function candidatePreviewAnswerPrefixes(answerSdp, offerSections) {
    const out = new Set();
    for (const m of matchingPreviewAnswerFormatLines(answerSdp.split(/\r?\n/), offerSections)) {
        out.add(m.prefix);
    }
    return out;
}
/**
 * Promotes Chromium's default `profile-level-id=42(e0|c0|00)1f` in active
 * receiving `m=video` sections of `answerSdp` strictly per payload type:
 * `a=fmtp:<pt>` is updated iff `<pt>` is listed in the section's `m=video`,
 * maps uniquely to `a=rtpmap:<pt> H264/90000`, has a unique `a=fmtp:<pt>` with
 * `level-asymmetry-allowed=1` and `packetization-mode=1`, matches the exact
 * same `<pt>` and `profile_idc`/constraints prefix in the corresponding offer
 * section, and `levelHexByPrefix` carries a verified ceiling for that prefix.
 * RTX, non-H.264, `packetization-mode=0`, non-asymmetric, explicit non-`1f`,
 * and other H.264 payload types stay untouched.
 */
function promoteLocalPreviewAnswerLevel(answerSdp, levelHexByPrefix, offerSections) {
    if (levelHexByPrefix.size === 0 || offerSections.size === 0) {
        return answerSdp;
    }
    const eol = answerSdp.includes('\r\n') ? '\r\n' : '\n';
    const lines = answerSdp.split(/\r?\n/);
    for (const { lineIdx, prefix } of matchingPreviewAnswerFormatLines(lines, offerSections)) {
        const levelHex = levelHexByPrefix.get(prefix);
        if (levelHex && /^(?:28|32|33)$/.test(levelHex)) {
            lines[lineIdx] = lines[lineIdx].replace(PREVIEW_DEFAULT_PROFILE_LEVEL_RE[prefix], `$1$2${levelHex}`);
        }
    }
    return lines.join(eol);
}
const PRELOAD_FG_STAGE_STATES = new Set(['IDLE', 'FG_TILED', 'BG_HELD', 'FG_UNTILED']);
const PRELOAD_FG_STAGE_EXIT_REASONS = new Set([
    'user_exit',
    'bg_app_switch',
    'user_resize',
    'teardown',
]);
const PRELOAD_FG_STAGE_SPLIT_REASONS = new Set([
    'enter',
    'active',
    'hold',
    'untiled',
    'user_exit',
    'bg_app_switch',
    'user_resize',
    'teardown',
]);
const PRELOAD_FG_STAGE_MAX_OWNER_ROOT = 512;
function fgStageActiveMetaOf(raw, allowExitReason) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return undefined;
    }
    const rec = raw;
    const out = {};
    if (typeof rec['ownerRootConversationId'] === 'string') {
        const trimmed = rec['ownerRootConversationId'].trim();
        if (trimmed.length > 0 &&
            trimmed.length <= PRELOAD_FG_STAGE_MAX_OWNER_ROOT) {
            out.ownerRootConversationId = trimmed;
        }
    }
    const rawState = rec['stageState'];
    if (typeof rawState === 'string' && PRELOAD_FG_STAGE_STATES.has(rawState)) {
        out.stageState = rawState;
    }
    const rawSession = rec['stagedSessionId'];
    if (typeof rawSession === 'number' &&
        Number.isSafeInteger(rawSession) &&
        rawSession > 0) {
        out.stagedSessionId = rawSession;
    }
    if (typeof rec['splitHeld'] === 'boolean') {
        out.splitHeld = rec['splitHeld'];
    }
    const rawExit = rec['exitReason'];
    if (allowExitReason &&
        out.splitHeld !== true &&
        (out.stageState === 'IDLE' ||
            out.stageState === 'FG_UNTILED' ||
            (rawState === undefined && out.stageState === undefined)) &&
        typeof rawExit === 'string' &&
        PRELOAD_FG_STAGE_EXIT_REASONS.has(rawExit)) {
        out.exitReason = rawExit;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}
function fgStageWindowStateOf(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { active: false, splitHeld: false, stageState: 'IDLE' };
    }
    const rec = raw;
    const rawState = rec['stageState'];
    const stageState = typeof rawState === 'string' && PRELOAD_FG_STAGE_STATES.has(rawState)
        ? rawState
        : rec['active'] === true
            ? 'FG_TILED'
            : 'IDLE';
    const active = stageState === 'FG_TILED';
    const splitHeld = stageState === 'IDLE'
        ? false
        : typeof rec['splitHeld'] === 'boolean'
            ? rec['splitHeld']
            : stageState === 'FG_TILED' || stageState === 'BG_HELD';
    const meta = fgStageActiveMetaOf(raw, !active && !splitHeld);
    return {
        ...(meta ?? {}),
        active,
        splitHeld,
        stageState,
    };
}
const fgStageActiveSubscribers = new Set();
let fgStageActiveIpcAttached = false;
const dispatchFgStageActive = (_event, raw, rawMeta) => {
    if (typeof raw !== 'boolean') {
        return;
    }
    const meta = fgStageActiveMetaOf(rawMeta, !raw);
    for (const sub of [...fgStageActiveSubscribers]) {
        try {
            if (meta !== undefined) {
                sub.callback(raw, meta);
            }
            else {
                sub.callback(raw);
            }
        }
        catch (_e) {
            // Isolate individual subscriber failures.
        }
    }
};
const fgStageSplitHeldSubscribers = new Set();
let fgStageSplitHeldIpcAttached = false;
const dispatchFgStageSplitHeld = (_event, raw, rawReason, rawMeta) => {
    if (typeof raw !== 'boolean') {
        return;
    }
    const reason = typeof rawReason === 'string' &&
        PRELOAD_FG_STAGE_SPLIT_REASONS.has(rawReason)
        ? rawReason
        : undefined;
    const meta = fgStageActiveMetaOf(rawMeta, !raw);
    for (const sub of [...fgStageSplitHeldSubscribers]) {
        try {
            if (meta !== undefined) {
                sub.callback(raw, reason, meta);
            }
            else if (reason !== undefined) {
                sub.callback(raw, reason);
            }
            else {
                sub.callback(raw);
            }
        }
        catch (_e) {
            // Isolate individual subscriber failures.
        }
    }
};
const PREVIEW_PORT_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;
const PREVIEW_PORT_TOKEN_TTL_MS = 5000;
const PREVIEW_MAX_PENDING_PORT_TOKENS = 16;
const useLocalPreviewPort = !isRemoteWindow && process.platform === 'win32';
const pendingPreviewPortTokens = new Map();
function closePreloadPorts(ports) {
    if (!Array.isArray(ports)) {
        return;
    }
    for (const p of ports) {
        try {
            p?.close?.();
        }
        catch {
            // ignore close failures on rejected/unexpected ports
        }
    }
}
function consumePendingPreviewPortToken(token) {
    if (!pendingPreviewPortTokens.has(token)) {
        return false;
    }
    const timer = pendingPreviewPortTokens.get(token);
    pendingPreviewPortTokens.delete(token);
    if (timer !== undefined) {
        clearTimeout(timer);
    }
    return true;
}
if (useLocalPreviewPort) {
    electron_1.ipcRenderer.on('computer-preview:port', (event, payload) => {
        const token = payload?.token;
        const sessionId = payload?.sessionId;
        const ports = event.ports;
        if (!Array.isArray(ports) ||
            ports.length !== 1 ||
            !ports[0] ||
            typeof token !== 'string' ||
            typeof sessionId !== 'string' ||
            sessionId.length === 0 ||
            !consumePendingPreviewPortToken(token)) {
            closePreloadPorts(ports);
            return;
        }
        const origin = window.location?.origin;
        if (typeof origin !== 'string' ||
            origin.length === 0 ||
            origin === 'null') {
            closePreloadPorts(ports);
            return;
        }
        try {
            window.postMessage({ type: 'orbit-computer-preview-port', token, sessionId }, origin, [ports[0]]);
        }
        catch {
            closePreloadPorts(ports);
        }
    });
}
async function openComputerPreviewPort(request) {
    if (!request || typeof request !== 'object') {
        throw new Error('OPEN_FAILED: bad port request');
    }
    const token = request.token;
    if (typeof token !== 'string' || !PREVIEW_PORT_TOKEN_RE.test(token)) {
        throw new Error('OPEN_FAILED: bad port token');
    }
    if (pendingPreviewPortTokens.has(token)) {
        throw new Error('OPEN_FAILED: duplicate port token');
    }
    if (pendingPreviewPortTokens.size >= PREVIEW_MAX_PENDING_PORT_TOKENS) {
        throw new Error('OPEN_FAILED: too many pending preview ports');
    }
    const maxH264Level = typeof request.maxH264Level === 'number' &&
        Number.isInteger(request.maxH264Level)
        ? request.maxH264Level
        : undefined;
    pendingPreviewPortTokens.set(token, undefined);
    let r;
    try {
        r = await electron_1.ipcRenderer.invoke('computer-preview:open-port', maxH264Level !== undefined ? { token, maxH264Level } : { token });
    }
    catch (err) {
        consumePendingPreviewPortToken(token);
        throw err;
    }
    const rec = (r && typeof r === 'object' ? r : {});
    if (rec['ok'] === false) {
        consumePendingPreviewPortToken(token);
        const errObj = (rec['error'] && typeof rec['error'] === 'object' ? rec['error'] : {});
        throw new Error(`${String(errObj['code'])}: ${String(errObj['message'])}`);
    }
    if (typeof rec['sessionId'] !== 'string' ||
        rec['sessionId'].length === 0 ||
        rec['type'] !== 'port' ||
        !Array.isArray(rec['mids'])) {
        consumePendingPreviewPortToken(token);
        throw new Error('OPEN_FAILED: invalid preview port response');
    }
    if (pendingPreviewPortTokens.has(token)) {
        const timer = setTimeout(() => {
            pendingPreviewPortTokens.delete(token);
        }, PREVIEW_PORT_TOKEN_TTL_MS);
        pendingPreviewPortTokens.set(token, timer);
    }
    return {
        sessionId: rec['sessionId'],
        type: 'port',
        mids: rec['mids'].filter((m) => typeof m === 'string'),
    };
}
const computerPreviewAPI = {
    ...(useLocalPreviewPort ? { openPort: openComputerPreviewPort } : {}),
    open: async () => {
        const r = await electron_1.ipcRenderer.invoke('computer-preview:open');
        // previewIpc.ts's PreviewOpenResult: a failure rejects as before, now
        // with a stable code first ("SIDECAR_MISSING: ...") the pane can show.
        if (r?.ok === false) {
            throw new Error(`${r.error?.code}: ${r.error?.message}`);
        }
        if (typeof r?.sessionId === 'string' && typeof r?.sdp === 'string') {
            if (previewOfferAsymmetry.size >= PREVIEW_MAX_TRACKED_OFFERS) {
                const oldest = previewOfferAsymmetry.keys().next().value;
                if (oldest !== undefined) {
                    previewOfferAsymmetry.delete(oldest);
                }
            }
            previewOfferAsymmetry.set(r.sessionId, previewOfferAsymmetryCodecs(r.sdp));
        }
        return { sessionId: r.sessionId, type: r.type, sdp: r.sdp };
    },
    answer: async (sessionId, sdp) => {
        const offerSections = previewOfferAsymmetry.get(sessionId);
        previewOfferAsymmetry.delete(sessionId);
        let negotiatedSdp = sdp;
        if (typeof sdp === 'string' && offerSections && offerSections.size > 0) {
            const prefixes = candidatePreviewAnswerPrefixes(sdp, offerSections);
            if (prefixes.size > 0) {
                const levelHexByPrefix = new Map();
                for (const prefix of prefixes) {
                    const levelHex = await probeLocalPreviewH264LevelHex(prefix);
                    if (levelHex) {
                        levelHexByPrefix.set(prefix, levelHex);
                    }
                }
                if (levelHexByPrefix.size > 0) {
                    negotiatedSdp = promoteLocalPreviewAnswerLevel(sdp, levelHexByPrefix, offerSections);
                }
            }
        }
        await electron_1.ipcRenderer.invoke('computer-preview:answer', sessionId, negotiatedSdp);
    },
    renew: (sessionId) => electron_1.ipcRenderer.invoke('computer-preview:renew', sessionId),
    close: (sessionId) => {
        previewOfferAsymmetry.delete(sessionId);
        return electron_1.ipcRenderer.invoke('computer-preview:close', sessionId);
    },
    getActive: () => electron_1.ipcRenderer.invoke('computer-preview:get-active'),
    onActive: (callback) => {
        const handler = (_event, active) => {
            callback(active === true);
        };
        electron_1.ipcRenderer.on('computer-preview:active', handler);
        return () => {
            electron_1.ipcRenderer.removeListener('computer-preview:active', handler);
        };
    },
    getActiveAgents: async () => actorIdsOf(await electron_1.ipcRenderer.invoke('computer-preview:get-active-agents')),
    onActiveAgents: (callback) => {
        const handler = (_event, ids) => {
            callback(actorIdsOf(ids));
        };
        electron_1.ipcRenderer.on('computer-preview:active-agents', handler);
        return () => {
            electron_1.ipcRenderer.removeListener('computer-preview:active-agents', handler);
        };
    },
    getActiveAgentScopes: async () => activeAgentScopesOf(await electron_1.ipcRenderer.invoke('computer-preview:get-active-agent-scopes')),
    onActiveAgentScopes: (callback) => {
        const handler = (_event, scopes) => {
            callback(activeAgentScopesOf(scopes));
        };
        electron_1.ipcRenderer.on('computer-preview:active-agent-scopes', handler);
        return () => {
            electron_1.ipcRenderer.removeListener('computer-preview:active-agent-scopes', handler);
        };
    },
    getPermissions: async () => permissionsOf(await electron_1.ipcRenderer.invoke('computer-permissions:get')),
    openPermissionSettings: async (pane) => {
        if (pane !== 'accessibility' && pane !== 'screenRecording') {
            throw new Error('openPermissionSettings: unknown pane');
        }
        return openSettingsResultOf(await electron_1.ipcRenderer.invoke('computer-permissions:open-settings', pane));
    },
    closePermissionGuide: async () => {
        await electron_1.ipcRenderer.invoke('computer-permissions:close-guide');
    },
    relaunchApp: async () => {
        await electron_1.ipcRenderer.invoke('computer-permissions:relaunch');
    },
    syncAgentAttention: async (state) => {
        try {
            await electron_1.ipcRenderer.invoke('computer-permissions:sync-attention', state);
        }
        catch (_e) {
            // Computer use is off (no handler) or the snapshot was refused.
        }
    },
    getParkedConfirmation: async (displayId) => {
        if (typeof displayId !== 'string' ||
            !/^[A-Za-z0-9_-]{22}$/.test(displayId)) {
            return null;
        }
        try {
            return parkedConfirmationOf(await electron_1.ipcRenderer.invoke('computer-permissions:get-parked-confirmation', displayId));
        }
        catch (_e) {
            return null; // computer use is off
        }
    },
    confirmParkedOp: async (displayId, choice) => {
        // Fail-closed `deny` and `take_over` drop the parked op immediately with
        // zero desktop actuation even when an unfocused tiled-window click consumed
        // transient activation; `approve` (and any unknown choice) requires an
        // active user gesture.
        if (choice !== 'deny' && choice !== 'take_over' && !userActivated()) {
            return { ok: false, reason: 'no_user_activation' };
        }
        try {
            return confirmResultOf(await electron_1.ipcRenderer.invoke('computer-permissions:confirm-parked-op', displayId, choice));
        }
        catch (_e) {
            return { ok: false, reason: 'unavailable' };
        }
    },
    getAppPolicies: async (opts) => {
        try {
            return appPoliciesOf(await electron_1.ipcRenderer.invoke('computer-permissions:get-app-policies', opts?.icons === true ? { icons: true } : {}));
        }
        catch (_e) {
            return { status: 'none', apps: [] };
        }
    },
    setAppPolicy: async (bundleId, choice, name) => {
        if (!userActivated()) {
            return { ok: false, reason: 'no_user_activation' };
        }
        try {
            return okOf(await electron_1.ipcRenderer.invoke('computer-permissions:set-app-policy', bundleId, choice, name));
        }
        catch (_e) {
            return { ok: false, reason: 'unavailable' };
        }
    },
    getAppConsent: async (appKey) => {
        if (typeof appKey !== 'string' ||
            appKey.length === 0 ||
            appKey.length > 255) {
            return null;
        }
        try {
            return appConsentOf(await electron_1.ipcRenderer.invoke('computer-permissions:get-app-consent', appKey));
        }
        catch (_e) {
            return null; // computer use is off
        }
    },
    getAppIcon: async (bundleId) => {
        if (!isValidAppIconBundleId(bundleId)) {
            return null;
        }
        try {
            return appIconOf(await electron_1.ipcRenderer.invoke('computer-preview:get-app-icon', bundleId), bundleId);
        }
        catch (_e) {
            return null; // computer use is off or unavailable
        }
    },
    setAppPolicyFromCard: async (token, choice) => {
        if (!userActivated()) {
            return { ok: false, reason: 'no_user_activation' };
        }
        const v = await electron_1.ipcRenderer
            .invoke('computer-permissions:set-app-policy-from-card', token, choice)
            .catch(() => undefined);
        const o = (v && typeof v === 'object' ? v : {});
        if (o['ok'] === true) {
            return { ok: true };
        }
        return {
            ok: false,
            reason: CONSENT_REFUSALS.find((x) => x === o['reason']) ?? 'unavailable',
        };
    },
    revokeAllAlways: async () => {
        if (!userActivated()) {
            return { ok: false, reason: 'no_user_activation' };
        }
        try {
            return okOf(await electron_1.ipcRenderer.invoke('computer-permissions:revoke-all-always'));
        }
        catch (_e) {
            return { ok: false, reason: 'unavailable' };
        }
    },
    stopAll: async () => {
        await electron_1.ipcRenderer.invoke('computer-preview:stop-all');
    },
    onStopAll: (callback) => {
        const handler = (_event, raw) => {
            const e = stopAllEventOf(raw);
            if (e) {
                callback(e);
            }
        };
        electron_1.ipcRenderer.on('computer-preview:stopped-all', handler);
        return () => {
            electron_1.ipcRenderer.removeListener('computer-preview:stopped-all', handler);
        };
    },
    ...(process.platform === 'darwin'
        ? {
            onBrowserDenied: (callback) => {
                if (typeof callback !== 'function') {
                    throw new TypeError('onBrowserDenied: callback must be a function');
                }
                let active = true;
                const handler = (_event, raw) => {
                    if (!active) {
                        return;
                    }
                    const parsed = browserDeniedEventOf(raw);
                    if (parsed) {
                        callback(parsed);
                    }
                };
                electron_1.ipcRenderer.on(PRELOAD_BROWSER_DENIED_CHANNEL, handler);
                return () => {
                    if (!active) {
                        return;
                    }
                    active = false;
                    electron_1.ipcRenderer.removeListener(PRELOAD_BROWSER_DENIED_CHANNEL, handler);
                };
            },
        }
        : {}),
    stopAgent: async (actorId) => {
        await electron_1.ipcRenderer.invoke('computer-preview:stop-agent', actorId);
    },
    getFinalScreenshots: async (rootConversationId) => {
        if (typeof rootConversationId !== 'string' ||
            rootConversationId === '*' ||
            rootConversationId.length === 0 ||
            rootConversationId.length > 256) {
            return [];
        }
        try {
            return finalScreenshotsOf(await electron_1.ipcRenderer.invoke('computer-preview:get-final-screenshots', rootConversationId)).filter((s) => s.rootConversationId === rootConversationId);
        }
        catch (_e) {
            return [];
        }
    },
    onFinalScreenshots: (callback) => {
        const handler = (_event, raw) => {
            const update = finalScreenshotsUpdateOf(raw);
            if (update) {
                callback(update);
            }
        };
        electron_1.ipcRenderer.on('computer-preview:final-screenshots', handler);
        return () => {
            electron_1.ipcRenderer.removeListener('computer-preview:final-screenshots', handler);
        };
    },
    dismissFinalScreenshots: async (rootConversationId, bundleId) => {
        if (typeof rootConversationId !== 'string' ||
            rootConversationId === '*' ||
            rootConversationId.length === 0 ||
            rootConversationId.length > 256) {
            return;
        }
        try {
            await electron_1.ipcRenderer.invoke('computer-preview:dismiss-final-screenshots', rootConversationId, bundleId);
        }
        catch (_e) {
            // Computer use is off or preview IPC unregistered.
        }
    },
    clearConversationFinalScreenshots: async (rootConversationId) => {
        if (typeof rootConversationId !== 'string' ||
            rootConversationId === '*' ||
            rootConversationId.length === 0 ||
            rootConversationId.length > 256) {
            return;
        }
        try {
            await electron_1.ipcRenderer.invoke('computer-preview:clear-conversation-final-screenshots', rootConversationId);
        }
        catch (_e) {
            // Computer use is off or preview IPC unregistered.
        }
    },
    openFinishedApp: async (rootConversationId, bundleId) => {
        if (!userActivated()) {
            return { ok: false, reason: 'no_user_activation' };
        }
        if (typeof rootConversationId !== 'string' ||
            rootConversationId === '*' ||
            rootConversationId.length === 0 ||
            rootConversationId.length > 256 ||
            typeof bundleId !== 'string' ||
            !/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(bundleId)) {
            return { ok: false, reason: 'invalid_request' };
        }
        try {
            return openFinishedAppResultOf(await electron_1.ipcRenderer.invoke('computer-preview:open-finished-app', rootConversationId, bundleId));
        }
        catch (_e) {
            return { ok: false, reason: 'unavailable' };
        }
    },
    getFgStageActive: async () => {
        const raw = await electron_1.ipcRenderer.invoke('computer:get-fg-stage-active');
        return raw === true;
    },
    getFgStageState: async () => {
        const raw = await electron_1.ipcRenderer.invoke('computer:get-fg-stage-state');
        return fgStageWindowStateOf(raw);
    },
    onFgStageActive: (callback) => {
        if (typeof callback !== 'function') {
            return () => { };
        }
        const sub = { callback };
        fgStageActiveSubscribers.add(sub);
        if (!fgStageActiveIpcAttached) {
            fgStageActiveIpcAttached = true;
            electron_1.ipcRenderer.on('computer:fg-stage-active', dispatchFgStageActive);
        }
        return () => {
            if (!fgStageActiveSubscribers.delete(sub)) {
                return;
            }
            if (fgStageActiveSubscribers.size === 0 && fgStageActiveIpcAttached) {
                fgStageActiveIpcAttached = false;
                electron_1.ipcRenderer.removeListener('computer:fg-stage-active', dispatchFgStageActive);
            }
        };
    },
    getFgStageSplitHeld: async () => {
        const raw = await electron_1.ipcRenderer.invoke('computer:get-fg-stage-split-held');
        return raw === true;
    },
    onFgStageSplitHeld: (callback) => {
        if (typeof callback !== 'function') {
            return () => { };
        }
        const sub = { callback };
        fgStageSplitHeldSubscribers.add(sub);
        if (!fgStageSplitHeldIpcAttached) {
            fgStageSplitHeldIpcAttached = true;
            electron_1.ipcRenderer.on('computer:fg-stage-split-held', dispatchFgStageSplitHeld);
        }
        return () => {
            if (!fgStageSplitHeldSubscribers.delete(sub)) {
                return;
            }
            if (fgStageSplitHeldSubscribers.size === 0 &&
                fgStageSplitHeldIpcAttached) {
                fgStageSplitHeldIpcAttached = false;
                electron_1.ipcRenderer.removeListener('computer:fg-stage-split-held', dispatchFgStageSplitHeld);
            }
        };
    },
    exitFgStageSplit: async () => {
        const raw = await electron_1.ipcRenderer.invoke('computer:exit-fg-stage-split');
        return raw === true;
    },
};
electron_1.contextBridge.exposeInMainWorld('nativeNotifications', notificationAPI);
electron_1.contextBridge.exposeInMainWorld('nativeStorage', storageAPI);
electron_1.contextBridge.exposeInMainWorld('agent', agentAPI);
// Sidecar UIs: the toolkit maps them to plugin:// only where this exists. A
// local window's send sets the laptop's map; an SSH window's only refreshes
// its host's, which main builds from the host's server (remoteSidecars.ts).
electron_1.contextBridge.exposeInMainWorld('extensions', extensionsAPI);
if (isRemoteWindow) {
    // No laptop-only APIs (updater, logs, deep links with auth codes; main
    // refuses them too). Of electronNative, no built-in browser,
    // script jail or getPathForFile: dropped files get uploaded
    // instead of passing laptop paths to the remote agent. Remote paths can't
    // be shown in Finder either.
    // The toolkit uses window.sshRemote only where window.electronNative exists.
    const remoteNative = {
        getZoomLevel: electronNativeAPI.getZoomLevel,
        setTitleBarOverlay: electronNativeAPI.setTitleBarOverlay,
        minimize: electronNativeAPI.minimize,
        maximize: electronNativeAPI.maximize,
        unmaximize: electronNativeAPI.unmaximize,
        isMaximized: electronNativeAPI.isMaximized,
        ...(hasCustomWindowControls ? { customWindowControls: true } : {}),
        onMaximizedChange: electronNativeAPI.onMaximizedChange,
        close: electronNativeAPI.close,
        toggleDevTools: electronNativeAPI.toggleDevTools,
        zoomIn: electronNativeAPI.zoomIn,
        zoomOut: electronNativeAPI.zoomOut,
        resetZoom: electronNativeAPI.resetZoom,
        openExternal: electronNativeAPI.openExternal,
        relaunchApp: electronNativeAPI.relaunchApp,
        showContextMenu: electronNativeAPI.showContextMenu,
        closeContextMenu: electronNativeAPI.closeContextMenu,
        revealInFilePicker: () => Promise.resolve(),
    };
    electron_1.contextBridge.exposeInMainWorld('electronNative', remoteNative);
    electron_1.contextBridge.exposeInMainWorld('sshRemote', createRemoteSshRemoteAPI());
    // Read-only, so a mic blocked in the OS settings says so here too: the
    // toolkit takes the bridge only with all three methods. requestAccess reads
    // the status (main refuses mic:request-access): getUserMedia shows the OS
    // prompt once the user allows this host the mic.
    // The toolkit's contract (useVoiceBridge.ts's hostMayAsk): in an SSH window
    // desktopMic means the Hub asks once per host before the mic opens, so
    // voice waits on getUserMedia with no timeout until it first opens. The
    // mic permission reads granted until the user says Don't Allow, and denied
    // after; a refusal that still reads granted is "no answer" (an unfocused
    // window, an answer within the arming time, a closed window or dropped
    // host), which voice offers to try again. The question may also wait for
    // another sheet on the window. Change these and voice in SSH windows breaks.
    // TODO(nathanjuan): An explicit sshRemote.getMicAnswer?() instead.
    const remoteDesktopMic = {
        getAccessStatus: desktopMicAPI.getAccessStatus,
        requestAccess: desktopMicAPI.getAccessStatus,
        openSystemPreferences: desktopMicAPI.openSystemPreferences,
    };
    electron_1.contextBridge.exposeInMainWorld('desktopMic', remoteDesktopMic);
}
else {
    // Repeats updater.ts: on Linux only AppImages update themselves.
    if (process.platform !== 'linux' || process.env.APPIMAGE) {
        electron_1.contextBridge.exposeInMainWorld('electronUpdater', updaterAPI);
    }
    electron_1.contextBridge.exposeInMainWorld('dialog', dialogAPI);
    electron_1.contextBridge.exposeInMainWorld('logs', logsAPI);
    electron_1.contextBridge.exposeInMainWorld('deepLink', deepLinkAPI);
    electron_1.contextBridge.exposeInMainWorld('electronNative', electronNativeAPI);
    electron_1.contextBridge.exposeInMainWorld('ide', ideAPI);
    electron_1.contextBridge.exposeInMainWorld('wsl', wslAPI);
    electron_1.contextBridge.exposeInMainWorld('desktopMic', desktopMicAPI);
    electron_1.contextBridge.exposeInMainWorld('sshRemote', createLocalSshRemoteAPI());
    // Computer pane live preview: this computer's desktop host, local only.
    electron_1.contextBridge.exposeInMainWorld('orbitComputerPreview', computerPreviewAPI);
}
const HEX6_RE = /^#[0-9a-fA-F]{6}$/;
const HEX3_RE = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/;
const RGB_RE = /^rgba?\(\s*(\d{1,3})\s*(?:,|\s)\s*(\d{1,3})\s*(?:,|\s)\s*(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i;
const CSS_VAR_RE = /^var\(\s*(--[^,\s)]+)(?:\s*,\s*(.+))?\)$/;
function parseCssColorToHex6(raw) {
    const s = raw.trim();
    if (!s) {
        return undefined;
    }
    if (HEX6_RE.test(s)) {
        return s.toUpperCase();
    }
    const h3 = HEX3_RE.exec(s);
    if (h3) {
        return `#${h3[1]}${h3[1]}${h3[2]}${h3[2]}${h3[3]}${h3[3]}`.toUpperCase();
    }
    const rgb = RGB_RE.exec(s);
    if (!rgb) {
        return undefined;
    }
    if (rgb[4] !== undefined) {
        const a = rgb[4].endsWith('%')
            ? Number(rgb[4].slice(0, -1)) / 100
            : Number(rgb[4]);
        if (!Number.isFinite(a) || a < 1) {
            return undefined;
        }
    }
    const h2 = (v) => Math.max(0, Math.min(255, Math.round(Number(v))))
        .toString(16)
        .padStart(2, '0');
    return `#${h2(rgb[1])}${h2(rgb[2])}${h2(rgb[3])}`.toUpperCase();
}
// TODO(yushis): Push `wcvBrowser.setThemeColor` directly from toolkit `themeProvider`
// and remove this interim `:root` `--background` MutationObserver bridge.
function installHubSurfaceThemeAutoSync() {
    const g = globalThis;
    if (!g.document ||
        typeof g.getComputedStyle !== 'function' ||
        (g.top && g.self && g.top !== g.self)) {
        return;
    }
    let lastSyncedHex = '';
    let observedRoot = null;
    const syncNow = () => {
        const rootEl = g.document?.documentElement;
        if (!rootEl) {
            return;
        }
        if (observedRoot !== rootEl && typeof g.MutationObserver === 'function') {
            observedRoot = rootEl;
            new g.MutationObserver(syncNow).observe(rootEl, {
                attributes: true,
                attributeFilter: ['style', 'class', 'data-theme'],
            });
        }
        const style = g.getComputedStyle?.(rootEl);
        let cur = style?.getPropertyValue?.('--background')?.trim() ?? '';
        for (let depth = 0; depth < 3 && cur; depth++) {
            const hex = parseCssColorToHex6(cur);
            if (hex) {
                cur = hex;
                break;
            }
            const m = CSS_VAR_RE.exec(cur);
            if (!m) {
                break;
            }
            cur = style?.getPropertyValue?.(m[1])?.trim() || m[2]?.trim() || '';
        }
        const hex = parseCssColorToHex6(cur);
        if (hex && hex !== lastSyncedHex) {
            lastSyncedHex = hex;
            void Promise.resolve(electron_1.ipcRenderer.invoke('wcv:set-theme-color', hex)).catch(() => undefined);
        }
    };
    syncNow();
    g.document.addEventListener?.('DOMContentLoaded', syncNow);
    g.addEventListener?.('load', syncNow);
}
const FLAG_KEY = 'jetski.developer.customFlagOverrides';
const MIG_KEY = `${FLAG_KEY}.migrated`;
const WRITE_EV = 'orbit-flag-overrides-write';
const parseFlags = (v) => {
    try {
        const p = typeof v === 'string' ? JSON.parse(v) : null;
        return p && typeof p === 'object' && !Array.isArray(p) ? String(v) : null;
    }
    catch {
        return null;
    }
};
/** Hydrates and mirrors `jetski.developer.customFlagOverrides` via `app_storage.json` across ephemeral LS ports. */
function installCustomFlagOverridesSync() {
    const g = globalThis;
    const h = g.location?.hostname;
    const okHost = !g.location ||
        (/^https?:$/.test(g.location.protocol ?? '') &&
            (h === '127.0.0.1' || h === 'localhost'));
    if (!okHost || (g.top && g.self && g.top !== g.self)) {
        return;
    }
    // Own writes not yet acknowledged; their broadcasts are echoed back before
    // the reply, so any broadcast seen meanwhile is superseded by our write.
    let pending = 0;
    const persist = (v) => {
        pending++;
        void Promise.resolve(electron_1.ipcRenderer.invoke('storage:update-items', {
            [FLAG_KEY]: v,
            [MIG_KEY]: 'true',
        }))
            .catch(() => { })
            .finally(() => pending--);
    };
    const runMain = (js) => void Promise.resolve(electron_1.webFrame.executeJavaScript?.(js)).catch(() => { });
    let s;
    let last = null;
    let suppress = false;
    try {
        if (!g.localStorage?.getItem || !g.localStorage.setItem) {
            return;
        }
        s = g.localStorage;
        const m = electron_1.ipcRenderer.sendSync?.('storage:get-items-sync');
        if (!m || typeof m !== 'object') {
            // Untrusted sender or IPC failure: never treat as a fresh install.
            return;
        }
        const kv = m;
        const migrated = MIG_KEY in kv || FLAG_KEY in kv;
        const disk = parseFlags(kv[FLAG_KEY]);
        const localRaw = s.getItem(FLAG_KEY);
        const local = parseFlags(localRaw);
        last = migrated ? disk : local;
        if (disk !== null && localRaw !== disk) {
            s.setItem(FLAG_KEY, disk);
        }
        else if (!migrated && local !== null) {
            persist(local);
        }
        else if (migrated && disk === null && localRaw !== null) {
            s.removeItem?.(FLAG_KEY);
        }
    }
    catch {
        return;
    }
    const syncOut = () => {
        try {
            const raw = suppress ? undefined : s.getItem(FLAG_KEY);
            const next = raw ? parseFlags(raw) : null;
            const valid = raw === null || next !== null;
            if (raw !== undefined && valid && next !== last) {
                last = next;
                persist(next);
            }
        }
        catch {
            // Ignore storage access errors during unload.
        }
    };
    // Not `storage`: that fires when another window on the same origin wrote
    // the shared localStorage, and that window persists its own change.
    [WRITE_EV, 'pagehide', 'beforeunload'].forEach((ev) => g.addEventListener?.(ev, syncOut));
    g.addEventListener?.('visibilitychange', syncOut);
    const kJson = JSON.stringify(FLAG_KEY);
    runMain(`(()=>{const P=window.Storage?.prototype,L=window.localStorage,K=${kJson},E=${JSON.stringify(WRITE_EV)};if(!P||!L||P.__orbitFlagHook)return;Object.defineProperty(P,'__orbitFlagHook',{value:1});const n=()=>{window.dispatchEvent(new Event(E))},si=P.setItem,ri=P.removeItem,cl=P.clear;P.setItem=function(k,v){si.call(this,k,v);if(this===L&&String(k)===K)n()};P.removeItem=function(k){ri.call(this,k);if(this===L&&String(k)===K)n()};P.clear=function(){cl.call(this);if(this===L)n()}})()`);
    electron_1.ipcRenderer.on('storage:changed', (_e, changes) => {
        const raw = changes && FLAG_KEY in changes ? changes[FLAG_KEY] : undefined;
        const next = raw === null ? null : parseFlags(raw);
        if (raw === undefined || (raw !== null && next === null)) {
            return;
        }
        try {
            const cur = s.getItem(FLAG_KEY);
            if (cur === next) {
                last = next;
                return;
            }
            // A local value not yet persisted (or a newer write from another window
            // sharing this origin) wins over a possibly stale broadcast.
            if (pending > 0 || cur !== last) {
                return;
            }
            last = next;
            suppress = true;
            if (next === null) {
                s.removeItem?.(FLAG_KEY);
            }
            else {
                s.setItem(FLAG_KEY, next);
            }
            runMain(`window.dispatchEvent(new StorageEvent('storage',{key:${kJson},newValue:${JSON.stringify(next)},storageArea:window.localStorage}))`);
        }
        catch {
            // Ignore teardown write failures.
        }
        finally {
            suppress = false;
        }
    });
}
// wcvZOrderController.ts's WCV_HUB_*: a sandboxed preload can't import them.
exports.WCV_HUB_CURSOR_HOLE_STATE_CHANNEL = 'wcv:hub-cursor-hole-state';
exports.WCV_HUB_PROBE_POINT_CHANNEL = 'wcv:hub-probe-point';
exports.WCV_HUB_PROBE_POINT_RESPONSE_CHANNEL = 'wcv:hub-probe-point-response';
const ACTIVE_HOLE_SEL = '[data-browser-hole]:not([data-browser-hole="false"])';
const CAP_PASSIVE = { capture: true, passive: true };
const OBS_OPTS = { childList: true, subtree: true, attributes: true };
const isFin = (v) => typeof v === 'number' && isFinite(v);
const isPosInt = (v) => isFin(v) && v > 0 && v % 1 === 0;
const normZoom = (z) => (isFin(z) && z > 0 ? z : 1);
/** Returns `true` iff window DIP `(dipX, dipY)` hits a leaf `[data-browser-hole]` placeholder. */
function isBareBrowserHoleAtDip(dipX, dipY, doc, rawZoom) {
    const [efp, qs] = [doc?.elementFromPoint, doc?.querySelector];
    const okArgs = isFin(dipX) && isFin(dipY) && typeof efp === 'function';
    if (!okArgs || (typeof qs === 'function' && !qs.call(doc, ACTIVE_HOLE_SEL))) {
        return false;
    }
    const z = normZoom(rawZoom);
    const [cx, cy] = [dipX / z, dipY / z];
    const el = isFin(cx) && isFin(cy) ? efp.call(doc, cx, cy) : null;
    const attr = el?.hasAttribute?.('data-browser-hole')
        ? (el.getAttribute?.('data-browser-hole') ?? 'false')
        : 'false';
    return attr !== 'false' && attr !== '';
}
/** Installs top-frame bare-hole cursor reporting and point-probe responses in flag-on Hub windows. */
function installWcvThreeLayerHoleReporter(deps) {
    const glob = globalThis;
    const isMain = deps?.isMainFrame ?? process.isMainFrame;
    const argv = deps?.argv ?? process.argv;
    const g = deps && 'win' in deps ? deps.win : (glob.window ?? glob);
    const topOk = g && (g.top === undefined || g.top === (g.self ?? g));
    const hasArg = Array.isArray(argv) && argv.includes(exports.WCV_THREE_LAYER_STACK_ARG);
    const canListen = topOk && typeof g?.addEventListener === 'function';
    if (isMain === false || !hasArg || !canListen) {
        return () => { };
    }
    const ipc = deps?.ipc ?? electron_1.ipcRenderer;
    const readZoom = deps?.getZoomFactor ?? (() => electron_1.webFrame.getZoomFactor?.());
    const getZoom = () => normZoom(readZoom());
    const getDoc = () => (deps && 'doc' in deps ? deps.doc : g.document);
    const Obs = g.MutationObserver ?? glob.MutationObserver;
    const hitAt = (x, y) => isBareBrowserHoleAtDip(x, y, getDoc(), getZoom());
    let [disposed, lastSent, rafId] = [false, false, null];
    let lastDip = null;
    let pending = null;
    let [obs, domTarget] = [null, null];
    const flush = () => {
        const [reason, cur] = [pending, lastDip];
        rafId = pending = null;
        if (!disposed && reason && cur) {
            const isHole = hitAt(cur.dipX, cur.dipY);
            const changed = isHole !== lastSent;
            lastSent = isHole;
            if (changed || (reason !== 'stationary-overlay' && isHole)) {
                ipc.send(exports.WCV_HUB_CURSOR_HOLE_STATE_CHANNEL, { ...cur, isHole, reason });
            }
        }
    };
    const schedule = (reason) => {
        if (!disposed && lastDip) {
            pending = reason !== 'stationary-overlay' ? reason : (pending ?? reason);
            const anim = g.requestAnimationFrame ? g : glob;
            if (rafId === null) {
                rafId = anim.requestAnimationFrame?.(flush) ?? null;
            }
        }
    };
    const updateCursor = (ev, reason) => {
        if (!disposed && isFin(ev?.clientX) && isFin(ev?.clientY)) {
            const z = getZoom();
            const [dipX, dipY] = [ev.clientX * z, ev.clientY * z];
            if (isFin(dipX) && isFin(dipY)) {
                lastDip = { dipX, dipY };
                schedule(reason);
            }
        }
    };
    const onMove = (ev) => updateCursor(ev, 'pointermove');
    const onDrag = (ev) => {
        if (ev?.isTrusted !== false) {
            updateCursor(ev, 'dragover');
        }
    };
    const onStationary = () => schedule('stationary-overlay');
    const onProbe = (_ev, req) => {
        const r = !Array.isArray(req) && typeof req === 'object' ? req : null;
        const [id, x, y] = [r?.requestId, r?.dipX, r?.dipY];
        if (!disposed && isPosInt(id) && isFin(x) && isFin(y)) {
            const isHole = hitAt(x, y);
            [lastDip, lastSent] = [{ dipX: x, dipY: y }, isHole];
            ipc.send(exports.WCV_HUB_PROBE_POINT_RESPONSE_CHANNEL, { requestId: id, isHole });
        }
    };
    const attachObs = () => {
        const root = !disposed && !obs ? getDoc()?.documentElement : null;
        if (root && typeof Obs === 'function') {
            (obs = new Obs(onStationary)).observe(root, OBS_OPTS);
        }
        return Boolean(obs);
    };
    const onReady = () => {
        domTarget?.removeEventListener?.('DOMContentLoaded', onReady);
        domTarget = null;
        attachObs();
    };
    const passive = { passive: true };
    g.addEventListener?.('pointermove', onMove, CAP_PASSIVE);
    g.addEventListener?.('dragenter', onDrag, CAP_PASSIVE);
    g.addEventListener?.('dragover', onDrag, CAP_PASSIVE);
    g.addEventListener?.('resize', onStationary, passive);
    g.addEventListener?.('scroll', onStationary, CAP_PASSIVE);
    ipc.on?.(exports.WCV_HUB_PROBE_POINT_CHANNEL, onProbe);
    if (!attachObs() && typeof Obs === 'function') {
        const curDoc = getDoc();
        domTarget = typeof curDoc?.addEventListener === 'function' ? curDoc : g;
        domTarget.addEventListener?.('DOMContentLoaded', onReady);
    }
    return () => {
        if (!disposed) {
            disposed = true;
            domTarget?.removeEventListener?.('DOMContentLoaded', onReady);
            obs?.disconnect();
            if (rafId !== null) {
                (g.cancelAnimationFrame ? g : glob).cancelAnimationFrame?.(rafId);
            }
            domTarget = obs = rafId = pending = null;
            g.removeEventListener?.('pointermove', onMove, CAP_PASSIVE);
            g.removeEventListener?.('dragenter', onDrag, CAP_PASSIVE);
            g.removeEventListener?.('dragover', onDrag, CAP_PASSIVE);
            g.removeEventListener?.('resize', onStationary, passive);
            g.removeEventListener?.('scroll', onStationary, CAP_PASSIVE);
            const off = ipc.removeListener ?? ipc.off;
            off?.call(ipc, exports.WCV_HUB_PROBE_POINT_CHANNEL, onProbe);
        }
    };
}
// Not SSH windows: no built-in browser tabs; flag overrides are the laptop's.
if (!isRemoteWindow) {
    installHubSurfaceThemeAutoSync();
    installCustomFlagOverridesSync();
    installWcvThreeLayerHoleReporter();
}
