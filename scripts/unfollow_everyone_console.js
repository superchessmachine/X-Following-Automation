(() => {
  const UNFOLLOW_CONFIG = {
    strategy: 'unfollow-all',
    targets: [],
  };

  const SETTINGS = {
    scrollPauseMs: 1300,
    scrollStepRatio: 0.75,
    minScrollStepPx: 350,
    bottomThresholdPx: 25,
    settleCycles: 2,
    stableCyclesAfterBottom: 5,
    unfollowPauseMs: 1400,
    confirmPollIntervalMs: 120,
    confirmTimeoutMs: 5000,
    confirmActionDelayMs: 350,
    rateLimitCooldownMs: 65000,
    rateLimitCheckIntervalMs: 2000,
  };

  const DEFAULT_SCROLL_NODE =
    document.scrollingElement || document.documentElement || document.body;
  const LOG_PREFIX = '[unfollow-automation]';

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const logInfo = (message) => console.log(`${LOG_PREFIX} ${message}`);
  const logWarn = (message) => console.warn(`${LOG_PREFIX} ${message}`);
  const logError = (message) => console.error(`${LOG_PREFIX} ${message}`);
  const RATE_LIMIT_SELECTORS = [
    '[data-testid="toast"]',
    '[role="alert"]',
    '[aria-live="polite"]',
    '[aria-live="assertive"]',
  ];
  const RATE_LIMIT_TEXT_PATTERNS = [
    'rate limit',
    'rate limited',
    'try reloading',
    'try again later',
    'too many requests',
    'automated behavior',
    'automated behaviour',
    'actions are limited',
    '429',
  ];
  const rateLimitState = {
    activeUntil: 0,
    reason: null,
    interceptInstalled: false,
  };

  const normalizeHandle = (value) => {
    if (!value) {
      return null;
    }
    const cleaned = value.replace(/^@+/, '').trim().toLowerCase();
    if (!cleaned) {
      return null;
    }
    return cleaned;
  };

  const rawTargets = Array.isArray(UNFOLLOW_CONFIG.targets)
    ? UNFOLLOW_CONFIG.targets
    : [];
  const targetSet = new Set(
    rawTargets
      .map((handle) => normalizeHandle(handle))
      .filter((handle) => !!handle)
  );
  const pendingTargets = new Set(targetSet);
  const strategy = UNFOLLOW_CONFIG.strategy || 'unfollow-all';

  const summary = {
    processed: 0,
    unfollowed: 0,
    skipped: 0,
    missingButtons: [],
    errors: [],
    unfollowedHandles: [],
  };

  const seenHandles = new Set();

  const getCells = () =>
    Array.from(document.querySelectorAll('[data-testid="UserCell"]'));

  const waitForInitialCells = async () => {
    for (let i = 0; i < 40; i += 1) {
      if (getCells().length > 0) {
        return true;
      }
      await sleep(250);
    }
    return getCells().length > 0;
  };

  const extractHandleFromHref = (href) => {
    if (!href || typeof href !== 'string') {
      return null;
    }
    const [path] = href.split(/[?#]/);
    const handle = path.replace(/^\/+/, '').trim();
    if (!handle || handle.includes('/') || !/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
      return null;
    }
    return handle;
  };

  const findHandleInCell = (cell) => {
    if (!cell) {
      return null;
    }
    const anchors = Array.from(cell.querySelectorAll('a[href^="/"]'));
    for (const anchor of anchors) {
      const handle = extractHandleFromHref(anchor.getAttribute('href'));
      if (handle) {
        return handle;
      }
    }
    return null;
  };

  const findUnfollowButton = (cell) => {
    if (!cell) {
      return null;
    }
    const selectors = [
      'div[role="button"][data-testid$="-unfollow"]',
      'button[data-testid$="-unfollow"]',
      'div[role="button"][data-testid$="-follow"]',
      'div[role="button"][aria-label*="Following"]',
      'button[aria-label*="Following"]',
      'div[role="button"]',
      'button',
    ];
    for (const selector of selectors) {
      const button = cell.querySelector(selector);
      if (!button) {
        continue;
      }
      const label = (button.getAttribute('aria-label') || '').toLowerCase();
      const text = (button.textContent || '').toLowerCase();
      if (
        selector.includes('-follow') ||
        label.includes('following') ||
        text.includes('following')
      ) {
        return button;
      }
    }
    return null;
  };

  const findRateLimitNotice = () => {
    for (const selector of RATE_LIMIT_SELECTORS) {
      const nodes = document.querySelectorAll(selector);
      for (const node of nodes) {
        const rawText = node && node.textContent ? node.textContent : '';
        const normalized = rawText.toLowerCase();
        if (!normalized) {
          continue;
        }
        if (RATE_LIMIT_TEXT_PATTERNS.some((pattern) => normalized.includes(pattern))) {
          return {
            element: node,
            text: rawText.replace(/\s+/g, ' ').trim(),
          };
        }
      }
    }
    return null;
  };

  const scheduleRateLimitCooldown = (reason) => {
    if (reason) {
      rateLimitState.reason = reason;
    }
    const proposedUntil = Date.now() + SETTINGS.rateLimitCooldownMs;
    if (proposedUntil > rateLimitState.activeUntil) {
      rateLimitState.activeUntil = proposedUntil;
    }
  };

  const waitOutRateLimit = async () => {
    if (rateLimitState.activeUntil <= Date.now()) {
      return;
    }
    const remainingMs = rateLimitState.activeUntil - Date.now();
    const reason =
      rateLimitState.reason ||
      'Rate limit detected while unfollowing accounts, pausing briefly.';
    logWarn(
      `${reason} Pausing for ${Math.ceil(remainingMs / 1000)} seconds before continuing.`
    );
    while (Date.now() < rateLimitState.activeUntil) {
      await sleep(SETTINGS.rateLimitCheckIntervalMs);
      const notice = findRateLimitNotice();
      if (notice) {
        scheduleRateLimitCooldown(notice.text);
      }
    }
    logInfo('Rate-limit pause finished, resuming automation.');
    rateLimitState.activeUntil = 0;
    rateLimitState.reason = null;
  };

  const handleRateLimitIfNeeded = async () => {
    const notice = findRateLimitNotice();
    if (notice) {
      scheduleRateLimitCooldown(notice.text);
    }
    if (rateLimitState.activeUntil > Date.now()) {
      await waitOutRateLimit();
      return true;
    }
    return false;
  };

  const installRateLimitInterceptor = () => {
    if (rateLimitState.interceptInstalled) {
      return;
    }
    rateLimitState.interceptInstalled = true;
    if (typeof window.fetch === 'function') {
      const originalFetch = window.fetch;
      window.fetch = async function patchedFetch(...args) {
        const response = await originalFetch.apply(this, args);
        if (response && response.status === 429) {
          scheduleRateLimitCooldown('HTTP 429 response detected (fetch).');
        }
        return response;
      };
    }
    if (
      typeof window.XMLHttpRequest === 'function' &&
      window.XMLHttpRequest.prototype &&
      typeof window.XMLHttpRequest.prototype.send === 'function'
    ) {
      const originalSend = window.XMLHttpRequest.prototype.send;
      window.XMLHttpRequest.prototype.send = function patchedSend(...args) {
        this.addEventListener(
          'load',
          () => {
            if (this && this.status === 429) {
              scheduleRateLimitCooldown('HTTP 429 response detected (XMLHttpRequest).');
            }
          },
          false
        );
        return originalSend.apply(this, args);
      };
    }
  };

  const findScrollContainer = () => {
    const firstCell = getCells()[0];
    if (!firstCell) {
      return DEFAULT_SCROLL_NODE;
    }
    let node = firstCell.parentElement;
    while (node && node !== document.body) {
      const style = window.getComputedStyle(node);
      if (
        (style.overflowY === 'auto' ||
          style.overflowY === 'scroll' ||
          style.overflowY === 'overlay') &&
        node.scrollHeight - node.clientHeight > 50
      ) {
        return node;
      }
      node = node.parentElement;
    }
    return DEFAULT_SCROLL_NODE;
  };

  const getScrollableNode = (node) => {
    if (!node || node === document.body || node === document.documentElement) {
      return DEFAULT_SCROLL_NODE;
    }
    return node;
  };

  const scrollDownOneStep = (node) => {
    const target = getScrollableNode(node);
    const scrollableHeight = Math.max(target.scrollHeight - target.clientHeight, 0);
    if (scrollableHeight === 0) {
      return true;
    }
    const step = Math.max(
      Math.floor(target.clientHeight * SETTINGS.scrollStepRatio),
      SETTINGS.minScrollStepPx
    );
    const nextTop = Math.min(target.scrollTop + step, scrollableHeight);
    target.scrollTop = nextTop;
    return scrollableHeight - nextTop <= SETTINGS.bottomThresholdPx;
  };

  const waitForConfirmationButton = async () => {
    const start = Date.now();
    while (Date.now() - start < SETTINGS.confirmTimeoutMs) {
      const confirmButton = document.querySelector(
        '[data-testid="confirmationSheetConfirm"], button[data-testid="confirmationSheetConfirm"]'
      );
      if (confirmButton) {
        return confirmButton;
      }
      await sleep(SETTINGS.confirmPollIntervalMs);
    }
    return null;
  };

  const shouldUnfollow = (normalizedHandle) => {
    if (!normalizedHandle) {
      return false;
    }
    if (strategy === 'unfollow-all') {
      return true;
    }
    if (strategy === 'unfollow-targets') {
      return targetSet.size === 0 ? false : targetSet.has(normalizedHandle);
    }
    if (strategy === 'keep-targets') {
      return !targetSet.has(normalizedHandle);
    }
    logWarn(
      `Unknown strategy "${strategy}", defaulting to skipping ${normalizedHandle}.`
    );
    return false;
  };

  const confirmIfNeeded = async () => {
    const confirmButton = await waitForConfirmationButton();
    if (confirmButton) {
      confirmButton.click();
      await sleep(SETTINGS.confirmActionDelayMs);
      return true;
    }
    return false;
  };

  const triggerUnfollow = async (cell, handleLabel) => {
    const button = findUnfollowButton(cell);
    if (!button) {
      summary.missingButtons.push(handleLabel);
      logWarn(`Could not find a Following button for ${handleLabel}.`);
      return false;
    }
    button.click();
    await confirmIfNeeded();
    summary.unfollowed += 1;
    summary.unfollowedHandles.push(handleLabel);
    logInfo(`Unfollowed ${handleLabel}`);
    await sleep(SETTINGS.unfollowPauseMs);
    return true;
  };

  const processVisibleCells = async () => {
    await handleRateLimitIfNeeded();
    const cells = getCells();
    let actions = 0;
    for (const cell of cells) {
      const handle = findHandleInCell(cell);
      if (!handle) {
        continue;
      }
      const normalized = normalizeHandle(handle);
      if (!normalized || seenHandles.has(normalized)) {
        continue;
      }
      seenHandles.add(normalized);
      pendingTargets.delete(normalized);
      summary.processed += 1;
      if (!shouldUnfollow(normalized)) {
        summary.skipped += 1;
        continue;
      }
      try {
        const acted = await triggerUnfollow(cell, `@${handle}`);
        if (acted) {
          actions += 1;
          await handleRateLimitIfNeeded();
        }
      } catch (error) {
        summary.errors.push({ handle: `@${handle}`, error });
        logError(`Unexpected error while unfollowing @${handle}: ${error.message}`);
      }
    }
    return actions;
  };

  const settleWithoutScrolling = async () => {
    for (let i = 0; i < SETTINGS.settleCycles; i += 1) {
      await sleep(SETTINGS.scrollPauseMs);
      await processVisibleCells();
    }
  };

  const logSummary = () => {
    logInfo(
      `Processed ${summary.processed} accounts. Unfollowed: ${summary.unfollowed}, skipped: ${summary.skipped}.`
    );
    if (summary.missingButtons.length > 0) {
      logWarn(
        `Missing Following button for ${summary.missingButtons.length} accounts: ${summary.missingButtons.join(
          ', '
        )}`
      );
    }
    if (pendingTargets.size > 0 && strategy !== 'unfollow-all') {
      logWarn(
        `The following handles never appeared in the list: ${Array.from(
          pendingTargets
        )
          .map((handle) => `@${handle}`)
          .join(', ')}`
      );
    }
    if (summary.errors.length > 0) {
      logError(
        `${summary.errors.length} errors occurred:\n${summary.errors
          .map(
            (entry) =>
              `${entry.handle}: ${entry.error && entry.error.message ? entry.error.message : entry.error}`
          )
          .join('\n')}`
      );
    }
  };

  const promptForConfirmation = () => {
    const response =
      window.prompt(
        'Type "y" (without quotes) to confirm you want to start the unfollow automation.'
      ) || '';
    const confirmed = response.trim().toLowerCase() === 'y';
    if (!confirmed) {
      logWarn('User did not confirm the action. Aborting automation.');
    }
    return confirmed;
  };

  const formatTimestampForFilename = () => {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
      now.getDate()
    )}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  };

  const downloadUnfollowedCsv = () => {
    if (!summary.unfollowedHandles || summary.unfollowedHandles.length === 0) {
      logInfo('No unfollows were performed, skipping the confirmation CSV.');
      return;
    }
    try {
      const csvRows = [
        'username',
        ...summary.unfollowedHandles.map((handle) => `"${handle.replace(/"/g, '""')}"`),
      ];
      const blob = new Blob([csvRows.join('\r\n')], { type: 'text/csv' });
      const blobUrl = URL.createObjectURL(blob);
      const downloadLink = document.createElement('a');
      const filename = `unfollowed_accounts_${formatTimestampForFilename()}.csv`;
      downloadLink.href = blobUrl;
      downloadLink.download = filename;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      logInfo(
        `Saved ${summary.unfollowedHandles.length} usernames to ${filename} for confirmation.`
      );
    } catch (error) {
      logError(
        `Failed to prepare the confirmation CSV: ${
          error && error.message ? error.message : error
        }`
      );
    }
  };

  const runAutomation = async () => {
    if (!promptForConfirmation()) {
      return;
    }
    logInfo(
      `Starting unfollow automation with strategy "${strategy}"${
        targetSet.size > 0 ? ` (${targetSet.size} configured handles)` : ''
      }.`
    );
    if (strategy === 'unfollow-targets' && targetSet.size === 0) {
      logWarn(
        'The "unfollow-targets" strategy was selected but no usernames were supplied. Nothing will be unfollowed.'
      );
    }
    if (strategy === 'keep-targets' && targetSet.size === 0) {
      logWarn(
        'The "keep-targets" strategy was selected with an empty username list. Every visible account will be unfollowed.'
      );
    }
    if (!(await waitForInitialCells())) {
      logError(
        'Could not find any visible following entries. Make sure the Following tab is open before running the script.'
      );
      return;
    }
    await settleWithoutScrolling();
    const scrollContainer = findScrollContainer();
    if (scrollContainer !== DEFAULT_SCROLL_NODE) {
      logInfo('Using the detected scrollable container inside the page.');
    } else {
      logInfo('Using the main document scroller.');
    }
    let reachedBottom = false;
    let stableCycles = 0;
    let previousSeenCount = seenHandles.size;
    while (stableCycles < SETTINGS.stableCyclesAfterBottom) {
      await processVisibleCells();
      if (!reachedBottom) {
        reachedBottom = scrollDownOneStep(scrollContainer);
        if (reachedBottom) {
          logInfo('Reached the end of the list, verifying stability before stopping…');
          stableCycles = 0;
        }
      } else {
        scrollDownOneStep(scrollContainer);
      }
      await sleep(SETTINGS.scrollPauseMs);
      if (seenHandles.size === previousSeenCount) {
        stableCycles += 1;
      } else {
        previousSeenCount = seenHandles.size;
        stableCycles = 0;
      }
    }
    await processVisibleCells();
    logSummary();
    downloadUnfollowedCsv();
    logInfo('Automation finished.');
  };

  installRateLimitInterceptor();
  runAutomation();
})();
