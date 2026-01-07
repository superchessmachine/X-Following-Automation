(async () => {
  const SCROLL_PAUSE_MS = 1200;
  const STABLE_CYCLE_LIMIT = 4;
  const INITIAL_NO_SCROLL_CYCLES = 3;
  const EDGE_SWEEPS = 2;
  const SCROLL_STEP_RATIO = 0.7;
  const MIN_SCROLL_STEP_PX = 300;
  const BOTTOM_THRESHOLD_PX = 15;
  const DEFAULT_SCROLL_NODE =
    document.scrollingElement || document.documentElement || document.body;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const getCells = () =>
    Array.from(document.querySelectorAll('button[data-testid="UserCell"]'));

  const waitForInitialCells = async () => {
    let attempts = 0;
    while (getCells().length === 0 && attempts < 40) {
      await sleep(250);
      attempts += 1;
    }
    return getCells().length > 0;
  };

  const extractHandleFromHref = (href) => {
    if (!href) {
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
    const anchors = Array.from(cell.querySelectorAll('a[href^="/"]'));
    for (const anchor of anchors) {
      const handle = extractHandleFromHref(anchor.getAttribute('href'));
      if (handle) {
        return handle;
      }
    }
    return null;
  };

  const findScrollContainer = () => {
    const firstCell = getCells()[0];
    if (!firstCell) {
      return DEFAULT_SCROLL_NODE;
    }
    let node = firstCell.parentElement;
    while (node && node !== document.body) {
      const { overflowY } = window.getComputedStyle(node);
      if (
        (overflowY === 'auto' ||
          overflowY === 'scroll' ||
          overflowY === 'overlay') &&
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

  const scrollToBottom = (node) => {
    const target = getScrollableNode(node);
    const maxTop = Math.max(target.scrollHeight - target.clientHeight, 0);
    target.scrollTop = maxTop;
  };

  const scrollToTop = (node) => {
    const target = getScrollableNode(node);
    target.scrollTop = 0;
  };

  const scrollDownOneStep = (node) => {
    const target = getScrollableNode(node);
    const scrollableHeight = Math.max(target.scrollHeight - target.clientHeight, 0);
    if (scrollableHeight === 0) {
      return true;
    }
    const step = Math.max(
      Math.floor(target.clientHeight * SCROLL_STEP_RATIO),
      MIN_SCROLL_STEP_PX
    );
    const nextTop = Math.min(target.scrollTop + step, scrollableHeight);
    target.scrollTop = nextTop;
    return scrollableHeight - nextTop <= BOTTOM_THRESHOLD_PX;
  };

  if (!(await waitForInitialCells())) {
    console.error(
      'Could not find any visible following entries. Scroll the list manually and try again.'
    );
    return;
  }

  console.log('Scrolling the page to load the entire following list…');
  const scrollContainer = findScrollContainer();
  if (scrollContainer !== DEFAULT_SCROLL_NODE) {
    console.log('Found scrollable list container, using it directly.');
  }

  const seen = new Set();
  const usernames = [];
  const captureVisibleHandles = () => {
    let added = 0;
    getCells().forEach((cell) => {
      const handle = findHandleInCell(cell);
      if (!handle) {
        return;
      }
      const normalized = handle.toLowerCase();
      if (seen.has(normalized)) {
        return;
      }
      seen.add(normalized);
      const formatted = `@${handle}`;
      usernames.push(formatted);
      added += 1;
      console.log(`Captured #${usernames.length}: ${formatted}`);
    });
    return added;
  };

  const waitBeforeScrolling = async () => {
    console.log(
      `Waiting briefly (${INITIAL_NO_SCROLL_CYCLES} cycles) before auto-scrolling…`
    );
    let stableCycles = 0;
    while (stableCycles < INITIAL_NO_SCROLL_CYCLES) {
      await sleep(SCROLL_PAUSE_MS);
      const added = captureVisibleHandles();
      if (added === 0) {
        stableCycles += 1;
      } else {
        stableCycles = 0;
      }
    }
    console.log('Finished initial settle without scrolling.');
  };

  const runEdgeVerificationSweeps = async (node) => {
    for (let i = 0; i < EDGE_SWEEPS; i += 1) {
      console.log(`Verification sweep ${i + 1}/${EDGE_SWEEPS}: scrolling to top.`);
      scrollToTop(node);
      await sleep(SCROLL_PAUSE_MS);
      captureVisibleHandles();
      console.log(
        `Verification sweep ${i + 1}/${EDGE_SWEEPS}: scrolling back to bottom.`
      );
      scrollToBottom(node);
      await sleep(SCROLL_PAUSE_MS);
      captureVisibleHandles();
    }
  };

  captureVisibleHandles();
  await waitBeforeScrolling();
  let previousCount = usernames.length;
  let stableCycles = 0;
  let reachedBottom = false;
  while (stableCycles < STABLE_CYCLE_LIMIT) {
    if (!reachedBottom) {
      reachedBottom = scrollDownOneStep(scrollContainer);
      if (reachedBottom) {
        console.log('Reached the bottom of the list, letting it settle…');
      }
    } else {
      scrollToBottom(scrollContainer);
    }
    await sleep(SCROLL_PAUSE_MS);
    captureVisibleHandles();
    if (usernames.length === previousCount) {
      stableCycles += 1;
    } else {
      stableCycles = 0;
      previousCount = usernames.length;
      console.log(`Captured ${usernames.length} usernames so far…`);
    }
  }

  await runEdgeVerificationSweeps(scrollContainer);

  if (usernames.length === 0) {
    console.warn(
      'No usernames were captured. Manually scroll the list and run the snippet again.'
    );
    return;
  }

  const csvRows = [
    'username',
    ...usernames.map((name) => `"${name.replace(/"/g, '""')}"`),
  ];
  const csvBlob = new Blob([csvRows.join('\r\n')], { type: 'text/csv' });
  const blobUrl = URL.createObjectURL(csvBlob);
  const downloadLink = document.createElement('a');
  downloadLink.href = blobUrl;
  downloadLink.download = 'following_usernames.csv';
  document.body.appendChild(downloadLink);
  downloadLink.click();
  downloadLink.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  console.log(`Saved ${usernames.length} usernames to following_usernames.csv`);
})();
