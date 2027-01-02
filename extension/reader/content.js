// VocaLume reading tools on any website: whole-page and web-novel translation, selection
// translation, translated subtitles for streaming video (anime and more), and on-screen
// OCR translation for manga. Text goes through the same engine VocaLume uses everywhere
// else (local PLaMo / desktop app / the API the user chose).
(() => {
  // A copy left behind by an extension reload has a dead connection; the one the background
  // injects for Alt+A must still start next to it. Older versions marked the page with `true`.
  if (window.__vocalumeReader?.alive?.()) return;
  const T = globalThis.VocaLumeReaderText, I18N = globalThis.VocaLumeReaderI18n;
  if (!T || !I18N || !chrome?.runtime?.id) return;
  window.__vocalumeReader = {alive: () => { try { return Boolean(chrome.runtime?.id); } catch { return false; } }};
  const t = I18N.t;
  const top = window.top === window;
  const host = location.hostname.toLowerCase();
  const pageLang = () => document.documentElement.lang || document.querySelector('meta[http-equiv="content-language" i]')?.content || '';

  // ---------- settings ----------
  const settings = {target: 'zh', glossary: [], selectionButton: true, review: true, subtitles: {enabled: false, mode: 'bilingual'}, autoSites: {}, pageMode: 'bilingual'};
  function applySettings(saved) {
    if ('speechMode' in saved) settings.desktop = saved.speechMode === 'desktop';
    if (saved.languageSettings) settings.target = saved.languageSettings.readTarget || settings.target;
    if ('readerGlossary' in saved) {
      const all = saved.readerGlossary || {};
      settings.glossary = [...(all.global || []), ...(all[host] || [])];
    }
    if ('extensionEnabled' in saved) masterOn = saved.extensionEnabled !== false;
    if ('translationEnabled' in saved) translateOn = saved.translationEnabled !== false;
    extensionOn = masterOn && translateOn;
    if ('readerSelectionButton' in saved) settings.selectionButton = saved.readerSelectionButton !== false;
    if ('readerSubtitles' in saved) settings.subtitles = {enabled: false, mode: 'bilingual', ...(saved.readerSubtitles || {})};
    if ('readerAutoSites' in saved) settings.autoSites = saved.readerAutoSites || {};
    if ('readerReview' in saved) settings.review = saved.readerReview !== false;
    if ('readerPageMode' in saved) settings.pageMode = saved.readerPageMode === 'replace' ? 'replace' : 'bilingual';
  }
  let masterOn = true, translateOn = true, extensionOn = false;
  const SETTING_KEYS = ['extensionEnabled', 'translationEnabled', 'languageSettings', 'readerGlossary', 'readerSelectionButton', 'readerSubtitles', 'readerAutoSites', 'readerPageMode', 'readerReview', 'writingQuality', 'writingStyle', 'speechMode'];
  // storage.onChanged can arrive before the initial read resolves. Apply the
  // latest value of each key once, before attaching a track or sending text.
  let initialChanges = {}, autoOnLoad = true;
  const ready = chrome.storage.local.get(SETTING_KEYS).then(saved => {
    applySettings({...saved, ...initialChanges});
    initialChanges = null;
  }).catch(() => {
    initialChanges = null;
    // A later, unrelated language change cannot grant either permission.
    masterOn = translateOn = extensionOn = false;
  });

  // ---------- translation client ----------
  let contextLost = false;
  const memo = new Map();
  const queue = [];
  const previews = new Map();
  let nextPreview = 0, epoch = 0;
  // Interactive requests get one reserved slot even during a full-page job.
  const urgent = [];
  // Adapted from Sakutto 1.15.2 src/dom/session.ts (selectionBusy, pump).
  // Copyright (c) 2026 jammaru. MIT, see vendor/SAKUTTO-LICENSE.txt.
  const activeSelections = new Set();
  function selectionBusy() { return activeSelections.size > 0; }
  // The desktop App reports how many texts its decoder works on at once. With three or more, every
  // page text is a sequence of its own: none has to wait for a partner, a finished title or a certain
  // markup. A few more wait in the App, so no lane idles for a round trip through the browser.
  let lanes = 0, urgentRunning = 0;
  const LOOKAHEAD = 3;
  const parallel = () => settings.desktop === true && lanes > 2;
  let laneConfirmations = 0;
  function noteLanes(value) {
    if (!Number.isInteger(value)) return;
    if (value > 0) laneConfirmations++;
    if (value === lanes) return;
    lanes = value;
    pump();
    if (page.active && page.manual) queueGaps();
  }
  // The App answers within a few milliseconds once connected. Do not hold a page for its first launch.
  const requestLanes = () => {
    const generation = epoch, confirmed = laneConfirmations;
    return Promise.resolve().then(() => chrome.runtime.sendMessage({type: 'reader-lanes'}))
      .then(reply => {
        // A timed-out probe also returns zero, even after a text confirmed the App's capacity.
        if (generation !== epoch || (reply?.lanes === 0 && confirmed !== laneConfirmations)) return;
        noteLanes(reply?.lanes);
      }).catch(() => {});
  };
  async function askLanes() {
    if (!settings.desktop || parallel()) return;
    let timer;
    try {
      await Promise.race([requestLanes(), new Promise(resolve => { timer = setTimeout(resolve, 40); })]);
    } finally {
      clearTimeout(timer);
    }
  }
  function pumpLanes() {
    while (urgent.length || (queue.length && running - urgentRunning < lanes + LOOKAHEAD)) {
      const now = urgent.length > 0, job = now ? urgent.shift() : queue.shift();
      running++;
      if (now) urgentRunning++;
      if (job.selection) activeSelections.add(job);
      job.run().then(job.resolve, job.reject).finally(() => {
        running--;
        if (now) urgentRunning--;
        if (job.selection) activeSelections.delete(job);
        pump();
        // A selection can finish after the review batch that yielded to it.
        // Resume only after foreground requests drain. Recheck the live page.
        if (now && !running && page.active && settings.review) pumpReviews();
      });
    }
  }
  // Finish the original viewport without starving a reader who jumps down.
  // Share the engine during sustained scrolling. Finish a short remaining
  // tail of headings/metadata together. A page jump still takes the next slot.
  let running = 0, single = 0, burst = 0, jumped = false, lastScrollTop = 0;
  // A short subheading and its longer, independent paragraph may
  // complete concurrently. Never skip over an intervening source node.
  function canStartBody(head, body) {
    return head?.initial && head.visible && head.wide && head.owner?.matches('h2,h3') &&
      preferOpeningBody(body) && body.owner.parentElement === head.owner.parentElement &&
      adjacentLines(head.owner, body.owner);
  }
  function nextReadingJob() {
    if (jumped || burst >= 4) {
      const fresh = queue.findIndex(job => job.visible && !job.initial);
      if (fresh >= 0 && (jumped || queue.some(job => job.initial && job.cost >= .7))) {
        burst = 0; jumped = false;
        return queue.splice(fresh, 1)[0];
      }
    }
    const job = (running >= 2 && !jumped && page.lead && !single && !urgent.length &&
      canStartBody(queue[0], queue[1])) ? queue.splice(1, 1)[0] : queue.shift();
    burst = job.initial ? burst + job.cost : 0;
    return job;
  }
  function followsParagraph(owner) {
    const previous = owner?.previousElementSibling;
    return !!(owner?.matches('article > p, article > section > p') && previous?.matches('p') &&
      page.blocks.has(previous));
  }
  // Names in chats, feeds and comments are handles. Editorial name rules do not apply to them.
  const CHATTER = '[role="log"],[role="feed"],[aria-live],[contenteditable],[class*="chat" i],[class*="comment" i],[id*="chat" i],[id*="comment" i],[itemprop="comment"]';
  // Isolate cached line results by owner. A sentence translated as one
  // member of a pack must not serve another paragraph, tab or selection.
  const lineOwners = new WeakMap();
  let lastLineOwner = 0;
  function lineRequest(owner, text, direction, generation, run, heading) {
    if (!settings.desktop || settings.target !== 'zh' || !page.active ||
        page.mode !== 'bilingual' || page.blocks.size < 8 || !['en-zh','ja-zh'].includes(direction) ||
        !owner?.matches('nav li, nav a, aside li, article li, article td, article th, article > p, article > section > p') ||
        text.length > (direction === 'ja-zh' ? 230 : 420) || /[\r\n<>]/u.test(text)) return;
    if (!lineOwners.has(owner)) lineOwners.set(owner, ++lastLineOwner);
    return {text, direction, generation, run, heading, id: lineOwners.get(owner), entry: page.blocks.get(owner)};
  }
  function lineCurrent(job) {
    const p = job.pack;
    return extensionOn && !contextLost && page.active && page.run === p.run &&
      epoch === p.generation && location.href === page.route && page.mode === 'bilingual' &&
      settings.desktop && settings.target === 'zh' && !settings.glossary.length &&
      p.entry?.state === 'busy' && page.blocks.get(job.owner) === p.entry &&
      p.entry.run === p.run && p.entry.source === p.text && job.owner.isConnected &&
      blockSource(job.owner) === p.text && automaticPageAllowed(job.owner, p.text) &&
      T.directionFor(p.text, settings.target, job.owner.closest('[lang]')?.lang || pageLang()) === p.direction;
  }
  function paragraphStarted(owner) {
    return followsParagraph(owner) && ['busy', 'done'].includes(page.blocks.get(owner.previousElementSibling)?.state);
  }
  function adjacentLines(earlier, later) {
    if (earlier.nextElementSibling !== later) return false;
    // Do not group across raw text, comments or markup. A specific host
    // can use a non-element delimiter to separate independently updated rows.
    let next = earlier.nextSibling;
    while (next?.nodeType === 3 && !next.nodeValue.trim()) next = next.nextSibling;
    return next === later;
  }
  // ceil((packable + 1) / 4), clamped to 2..4. Count across the
  // whole queue as before, but stop as soon as the width saturates.
  function paragraphWidth(jobs) {
    let count = 0;
    for (const job of jobs) if (job.pack && ++count === 12) return 4;
    return count < 8 ? 2 : 3;
  }
  function takeLines(first, start = 0) {
    if (!first.pack || !(page.lead || paragraphStarted(first.owner)) || jumped || urgent.length || !queue[start]?.pack) return null;
    const width = first.owner.matches('p') ? paragraphWidth(queue) : 8;
    const jobs = [first];
    for (let index = start; index < queue.length; index++) {
      const job = queue[index];
      const prior = jobs[jobs.length - 1];
      if (jobs.length >= width || !job.pack || job.pack.direction !== first.pack.direction ||
          !adjacentLines(prior.owner, job.owner) || job.owner.tagName !== first.owner.tagName ||
          job.owner.parentElement !== first.owner.parentElement) break;
      jobs.push(job);
    }
    if (jobs.length < 2) return null;
    const plan = T.lineBatch(jobs.map(job => job.pack.text), width);
    if (!plan) return null;
    jobs.length = plan.segments.length;
    // A look-ahead group may not cross the initial viewport or displace
    // the remaining work for just a pair of labels.
    if (start && (jobs.length < 3 || jobs.some(job => !job.initial || !job.visible))) return null;
    for (const job of jobs) {
      if (!lineCurrent(job) || (job.group?.copy && document.visibilityState !== 'visible')) return null;
      const p = job.pack;
      if (!(job.owner.matches('p')
        ? T.safeShortBody(job.owner, p.text)
        : T.safeLabel(job.owner, p.text))) return null;
    }
    if (start) queue.splice(start - 1, jobs.length);
    else queue.splice(0, jobs.length - 1);
    // Reference text was approved when this paragraph was queued. Read it
    // again now, exactly as for a single paragraph.
    const {heading, direction, run} = first.pack;
    const reference = direction === 'en-zh' && heading &&
      T.articleHeading(first.owner, page.blocks, direction, run, check => { first.pack.referenceCurrent = check; }) === heading ? heading : '';
    // Independent navigation labels have no prose reference. A replaced
    // sibling must not discard results for the remaining, unchanged owners.
    const labels = !reference && jobs.every(job => job.owner.matches('nav li, nav a, aside li'));
    return {jobs, text: plan.text, reference, labels};
  }
  // A short visible navigation list can leave the viewport while the
  // first few long paragraphs are decoding. Only use existing free slots.
  // No prefetch of unqueued text, no saved permission to read a hidden node.
  // Wait for the first translation and two more active jobs. Preserve
  // the original order within each list. Never pull a table or article forward.
  let activeLabelBatch = false;
  function preferOpeningBody(job) {
    return job?.initial && (job.visible || job.displaced) && job.wide && job.pack &&
      job.owner.matches('p') && job.pack.text.length >= 150;
  }
  function takeVisibleLabels() {
    // Do not fill two of the four available slots with metadata at once.
    if (activeLabelBatch || (running === 2 && preferOpeningBody(queue[0]))) return null;
    if (!page.lead || !page.active || page.earlyLabels >= 2 || running < 2 ||
        single || jumped || urgent.length || selectionBusy() ||
        !queue[0]?.wide || !queue[0].initial || (!queue[0].visible && !queue[0].displaced) ||
        Math.abs(scrollY - page.entryY) >= innerHeight * .2 ||
        !settings.desktop || settings.glossary.length || settings.target !== 'zh' ||
        page.mode !== 'bilingual') return null;
    // Bound the work even on feeds with thousands of pending items.
    for (let i = 1; i < Math.min(queue.length - 2, 32); i++) {
      const first = queue[i];
      if (!first.initial || !first.visible || !first.pack ||
          !first.owner.matches('nav li, nav a, aside li') ||
          queue[i - 1]?.owner?.nextElementSibling === first.owner ||
          first.owner.nextElementSibling !== queue[i + 1].owner ||
          queue[i + 1].owner?.nextElementSibling !== queue[i + 2].owner) continue;
      const batch = takeLines(first, i + 1);
      if (batch) {
        page.earlyLabels++;
        return batch;
      }
    }
    return null;
  }
  async function sendLines(batch) {
    const {jobs, text, reference, labels} = batch;
    const {direction, run, referenceCurrent} = jobs[0].pack;
    // A line reply can only complete for the registration that sent it.
    for (const job of jobs) if (job.group) {
      job.group.entry = job.pack.entry;
      if (job.group.dispatchState) dispatchMark(job.group).sent = true;
    }
    const parent = jobs[0].owner.parentElement;
    let results, disabled = false;
    try {
      // Dedicated local-only route, no generic reader/cloud fallback.
      const reply = await chrome.runtime.sendMessage({type: 'reader-local-lines', pageRun: run, text, direction, ...(reference && {pageHeading: reference})});
      if (reply?.ok) results = T.acceptLines(reply.text, jobs.map(job => job.pack.text));
      // A declined batch ('cancelled') may still need ordinary provider routing.
      // An explicit power-off must not fan out into a request for each line.
      else disabled = reply?.ok === false && reply.error === 'TRANSLATION_DISABLED';
    } catch (error) {
      if (/context invalidated/iu.test(error?.message || '')) contextLost = true;
    }
    // A heading or another paragraph can affect the entire prose group.
    // Never display such a group against a partially changed source.
    if (results && !labels && ((reference && referenceCurrent && !referenceCurrent()) ||
        !jobs.every((job, i) => job.owner.parentElement === parent &&
          (!i || adjacentLines(jobs[i-1].owner, job.owner)) && lineCurrent(job)))) {
      for (const job of jobs) job.reject(Object.assign(new Error('cancelled'), {staleBlock: job.pack.entry}));
      return;
    }
    const group = results && !reference && parent && {direction, parent: new WeakRef(parent),
      rows: jobs.map(job => new WeakRef(job.owner))};
    const retry = [];
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      if (results && labels && (job.owner.parentElement !== parent || !lineCurrent(job) ||
          !job.owner.matches('nav li, nav a, aside li') || !T.safeLabel(job.owner, job.pack.text))) {
        job.reject(Object.assign(new Error('cancelled'), {staleBlock: job.pack.entry}));
      } else if (!results && !lineCurrent(job)) job.reject(new Error('cancelled'));
      else if (disabled) job.reject(new Error('TRANSLATION_DISABLED'));
      else if (results) {
        job.pack.entry.contextual = !group;
        if (group) job.pack.entry.lineGroup = group;
        job.resolve(results[i]);
      } else {
        // No matched-prefix reuse, no new parallel work outside pump().
        job.pack = undefined;
        retry.push(job);
      }
    }
    queue.unshift(...retry);
  }

  // Give an article's own visible title and lead independent local decoder
  // slots. Do not concatenate them or grant a new context permission.
  function openingPair(owner) {
    const lead = page.coldLead, p = lead?.element, h = p?.previousElementSibling;
    if (!lead || page.lead || !page.active || jumped || urgent.length || selectionBusy() ||
        lead.run !== page.run || lead.generation !== epoch || location.href !== page.route ||
        !extensionOn || !settings.desktop || settings.target !== 'zh' || settings.glossary.length ||
        page.mode !== 'bilingual' || page.blocks.size < 8 || !p?.isConnected ||
        document.visibilityState !== 'visible' || !h?.matches('h1') ||
        [p,h].some(n => n.closest('nav,aside,footer,[role],form,blockquote,[aria-live],[contenteditable],[hidden],[inert],[aria-hidden="true"],[data-private],[data-sensitive],[translate="no"],[class*="chat" i],[class*="comment" i],[id*="chat" i],[id*="comment" i],[itemprop="comment"]')) ||
        (owner !== h && owner !== p) || !page.blocks.get(h)?.initial || !h.matches('article > h1, article > section > h1') ||
        page.blocks.get(p) !== lead.entry || !T.articleAllowed(p)) return false;
    let from;
    for (const node of [p,h]) {
      if (node.firstChild?.nodeType !== 3 || node.childNodes.length !== 1 ||
          !node.checkVisibility?.({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}) ||
          readingRank(node) >= 10) return false;
      const bounds = node.getBoundingClientRect();
      const left = Math.max(0, bounds.left), right = Math.min(innerWidth, bounds.right);
      const top = Math.max(0, bounds.top), bottom = Math.min(innerHeight, bounds.bottom);
      if (left >= right || top >= bottom || !node.contains(document.elementFromPoint((left+right)/2, (top+bottom)/2))) return false;
      const text = node.firstChild.nodeValue.trim();
      if (text.length < 12 || text.length > (node === h ? 180 : 420) ||
          !automaticPageAllowed(node,text) || (node === p && text !== lead.source)) return false;
      const lang = T.directionFor(text, settings.target, node.closest('[lang]')?.lang || pageLang());
      if ((from && lang !== from) || !['en-zh','ja-zh'].includes(lang)) return false;
      from = lang;
    }
    return true;
  }
  // A compact article can fill all four lanes with adjacent pairs just
  // after its lead is complete. Only its own visible, already queued H1
  // may use an extra slot. Never group it with prose or read ahead.
  let extraInFlight = false;
  function canFillTitle(job) {
    const lead = job?.openingTitle, title = job?.owner;
    if (!lead || !title || !page.lead || !page.active || extraInFlight ||
        single || jumped || urgent.length || selectionBusy() || contextLost ||
        !extensionOn || !settings.desktop || settings.glossary.length || settings.target !== 'zh' ||
        page.mode !== 'bilingual' || page.blocks.size < 8 || page.route !== location.href ||
        lead.run !== page.run || lead.generation !== epoch || document.visibilityState !== 'visible' ||
        !lead.element.isConnected || page.blocks.get(lead.element) !== lead.entry ||
        lead.entry.state !== 'done' || lead.element.previousElementSibling !== title ||
        !title.isConnected || page.blocks.get(title)?.state !== 'busy' ||
        title.childNodes.length !== 1 || title.firstChild?.nodeType !== 3 ||
        title.firstChild.nodeValue.trim() !== page.blocks.get(title).source ||
        !title.matches('article > h1, article > section > h1') ||
        !automaticPageAllowed(title, page.blocks.get(title).source) || readingRank(title) >= 10 ||
        !title.checkVisibility?.({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true})) return false;
    const r = title.getBoundingClientRect();
    const x = (Math.max(0,r.left) + Math.min(innerWidth,r.right))/2;
    const y = (Math.max(0,r.top) + Math.min(innerHeight,r.bottom))/2;
    return x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && title.contains(document.elementFromPoint(x,y));
  }
  // Fill a free helper slot with the next already queued article paragraph.
  // Never wait for partners, move content ahead of a user action, or extend
  // the scan. The app enforces actual hardware capacity (2, 4 or 5).
  function canFillBody(job) {
    const p = job?.pack, el = job?.owner;
    return !!(p && job.wide && page.lead && !extraInFlight && !activeLabelBatch &&
      !single && !jumped && !urgent.length && !selectionBusy() && page.blocks.size >= 8 &&
      document.visibilityState === 'visible' && el?.matches('p') && p.text.length >= 150 &&
      el.childNodes.length === 1 && el.firstChild.nodeType === 3 &&
      !el.closest('[role],[aria-live],form,[contenteditable],[hidden],[inert],[aria-hidden="true"],[data-private],[data-sensitive],aside,nav,footer,figure,blockquote,[class*="chat" i],[class*="comment" i],[id*="chat" i],[id*="comment" i],[itemprop="comment"]') &&
      el.checkVisibility?.({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}) &&
      T.articleAllowed(el) && lineCurrent(job));
  }
  function pump() {
    if (parallel()) { pumpLanes(); return; }
    // Only already-queued article text may fill the extra slots. No coalescing delay.
    const inArticle = () => page.blocks.size >= 8 && queue[0]?.wide && !jumped && !urgent.length;
    const available = () => {
      if (!inArticle()) return 2;
      // A normal job cannot join a page lease. Don't leave a row of page
      // requests waiting in the serial queue behind an unrelated job.
      if (single) return 1;
      if (!page.lead) {
        const lead = page.coldLead?.element;
        const job = queue[0];
        if (!lead || !running || !job?.initial) return 1;
        if (job.owner === lead && openingPair(lead)) return page.coldLead.source.length >= 150 ? 2 : 1;
        if (page.coldLead.scheduled && page.coldLead.run === page.run && page.coldLead.generation === epoch &&
            page.coldLead.entry === page.blocks.get(lead) && lead.isConnected && page.active &&
            location.href === page.route && document.visibilityState === 'visible' && settings.desktop &&
            extensionOn && settings.target === 'zh' && !settings.glossary.length && page.mode === 'bilingual' &&
            job.owner.matches('p') && job.pack && lineCurrent(job)) {
          const next = lead.nextElementSibling;
          if (job.owner === next) return page.coldLead.source.length >= 150 ? 3 : 2;
          // Refill a slot freed by the heading while the introduction is in
          // flight. Restrict this to an adjacent opening run of plain text.
          if (page.coldLead.source.length >= 150 && job.visible && running < 3 &&
              next?.matches('p') && next.isConnected && page.blocks.get(next)?.initial &&
              page.blocks.get(next)?.state === 'busy' && readingRank(next) === 0 &&
              adjacentLines(next, job.owner) && readingRank(job.owner) === 0 &&
              !settings.glossary.length && T.safeShortBody(job.owner, job.pack.text)) return 3;
        }
        return 1;
      }
      return 4;
    };
    while ((running < 5 + Number(extraInFlight) && urgent.length) ||
           (running < available() && queue.length) || (running === 4 && (canFillTitle(queue[0]) || canFillBody(queue[0])))) {
      // A selection can start while a page batch is in flight. Let the batch
      // finish but do not fill more page slots until the selection settles.
      if (selectionBusy() && !urgent.length) break;
      const extra = running === 4 && !urgent.length;
      const early = !extra && takeVisibleLabels();
      if (early) activeLabelBatch = true;
      const job = extra ? queue.shift() : early?.jobs[0] || urgent.shift() || nextReadingJob();
      if (extra) extraInFlight = true;
      if (job.selection) activeSelections.add(job);
      // The first completion releases its job before the browser paints.
      // A queued follower that can already join the same article need not
      // block the rest of the group until its own translation has finished.
      const pack = early || takeLines(job);
      const opener = !pack && job.wide && !page.lead && openingPair(job.owner) &&
        (job.owner !== page.coldLead.element || page.coldLead.source.length >= 150);
      const separate = !pack && (!job.wide || (!page.lead && !opener && !followsParagraph(job.owner)));
      if (opener && job.owner === page.coldLead.element) page.coldLead.scheduled = true;
      if (separate) single++;
      running++;
      const pending = pack ? sendLines(pack).catch(error => {
        for (const member of pack.jobs) member.reject(error);
      }) : job.run(opener).then(job.resolve, job.reject);
      pending.finally(() => {
        if (extra) extraInFlight = false;
        if (early) activeLabelBatch = false;
        if (job.selection) activeSelections.delete(job);
        if (separate) single--;
        running--;
        pump();
      });
    }
  }
  let gathering = false;
  const schedule = (run, priority = false, owner, size = 120, wide = false, pack, key, selection = false, group) => new Promise((resolve, reject) => {
    const job = {run, resolve, reject, owner, wide, pack, key, selection, group, cost: Math.min(1, Math.max(.2, size / 120)), initial: owner && page.blocks.get(owner)?.initial};
    (priority ? urgent : queue).push(job);
    if (pack && !priority && !page.lead && !parallel() && followsParagraph(owner)) {
      if (gathering) return;
      gathering = true;
      setTimeout(() => { gathering = false; pump(); }, 0);
      return;
    }
    pump();
  });
  async function request(text, direction, priority, local, glossary, onPreview, prose, pageRun, pageHeading, opening, retryAllowed, share, leaseRun) {
    if (!extensionOn) throw new Error('cancelled');
    if (contextLost) throw new Error('reload');
    if (local === 'recover-lead') {
      // Do not use the generic fallback on a disconnected port or an old worker.
      if (!Number.isSafeInteger(pageRun) || priority || glossary.length || prose ||
          !page.active || page.run !== pageRun || location.href !== page.route ||
          document.visibilityState !== 'visible' || !settings.desktop) throw new Error('cancelled');
      const response = await chrome.runtime.sendMessage({type: 'reader-local-recovery', pageRun, text, direction});
      if (!response?.ok) throw new Error(response?.error || 'failed');
      return String(response.text || '').trim();
    }
    const generation = epoch;
    const previewId = onPreview ? ++nextPreview : undefined;
    if (onPreview) previews.set(previewId, onPreview);
    try {
      // A closed port may trigger a legacy retry. Do not replay an old
      // selection or page block through a newly chosen translator.
      const runtime = {sendMessage(message) {
        if (generation !== epoch || !extensionOn) throw new Error('cancelled');
        // The legacy retry carries the body alone. Never replay a reference
        // through this route, even if the original paragraph is still current.
        if (message.type === 'translate' && retryAllowed && (message.pageHeading || !retryAllowed())) {
          // Only the first locally blocked fallback may release live copies.
          // A provider failure (even "cancelled") never grants a handoff.
          const error = new Error('cancelled');
          if (share && !share.portHandoff && !message.pageHeading &&
              (!share.copy || document.visibilityState === 'visible')) {
            error.lostOwner = share.entry;
            error.portHandoff = true;
            error.copy = {epoch: generation, portHandoff: true};
          }
          throw error;
        }
        return chrome.runtime.sendMessage(message);
      }};
      // This run is scheduling metadata only. Keep the original grouping,
      // prompt and legacy fallback independent of it.
      const lease = leaseRun && (!pageRun || opening) && retryAllowed?.();
      const response = await T.requestTranslation(runtime, {text, direction, priority, local, ...(lease && {leaseRun}), ...(pageRun && {pageRun}), ...(pageRun && pageHeading && {pageHeading}), ...(prose && {prose}), ...(opening && {opening}), ...(previewId && {previewId}), glossary: T.matchingTerms(text, glossary)});
      if (generation !== epoch) throw new Error('cancelled');
      noteLanes(response?.lanes);
      if (!response?.ok) throw new Error(response?.error || 'failed');
      return String(response.text || '').trim();
    } catch (error) {
      if (/context invalidated/iu.test(error?.message || '')) contextLost = true;
      throw error;
    } finally { previews.delete(previewId); }
  }
  /** Translates one block of text into the reading language. Resolves '' when nothing to do. */
  function translate(text, {priority = false, local = false, lang = pageLang(), plain = text, onPreview, owner, reviewed, sourceCurrent, copy, portHandoff = false} = {}) {
    const source = String(text || '').trim();
    const direction = T.directionFor(plain, settings.target, lang);
    if (!direction || !T.isTranslatable(plain)) return Promise.resolve('');
    if (reviewed && page.route !== location.href) return Promise.resolve('');
    const generation = epoch, run = page.run;
    const user = T.matchingTerms(source, settings.glossary);
    const nearby = owner?.previousElementSibling;
    const parent = nearby?.parentElement;
    // Only local term disambiguation reads this text. Model references use
    // the stricter articleHeading checks independently at dispatch time.
    function termContext() {
      if (!nearby || !parent || owner.parentElement !== parent || nearby.parentElement !== parent ||
          owner.previousElementSibling !== nearby || !nearby.matches('p,h1,h2,h3,h4,blockquote') ||
          nearby.matches(SKIP_SELECTOR) || owner.closest('[role="log"],[role="feed"]')) return '';
      const entry = page.blocks.get(nearby);
      const live = blockSource(nearby);
      if (!live || !automaticPageAllowed(nearby, live)) return '';
      if (!entry?.source) return live.slice(-320);
      if (entry.run !== run) return '';
      if (entry.source === live) return live.slice(-320);
      if (page.mode === 'replace' && entry.rendered === live && entry.swaps?.length &&
          entry.swaps.every(swapAlive) && automaticPageAllowed(nearby, entry.source)) return entry.source.slice(-320);
      return '';
    }
    const fill = !!(owner && page.blocks.get(owner)?.fill);
    const context = fill || user.length || !direction.endsWith('-zh') ? '' : termContext();
    const figure = !!owner?.closest('figure,figcaption,[role="figure"]');
    let glossary = T.readingTerms(source, direction, context, user, figure);
    const hinted = context && !user.length && glossary.length;
    if (direction === 'ja-zh' && !priority && settings.desktop && extensionOn &&
        page.mode === 'bilingual' && owner && !figure && !glossary.length && !settings.glossary.length &&
        owner.firstChild?.nodeType === 3 && owner.firstChild.nodeValue.trim() === source && T.articleAllowed(owner)) {
      glossary = T.articleSense(source, direction);
    }
    // Only editorial paragraphs qualify. Keep handles, creator and chat names intact.
    // The page flag also keeps 様子 (a state) from being read as a name.
    // さん after a common noun needs no name handling, so that paragraph is grouped normally.
    const prose = direction === 'ja-zh' && source.includes('さん') && !user.length && !priority &&
      !!(globalThis.VocaLumeTranslationGuards?.protectNames(source, [], [], true).entries.length ?? 1) &&
      !!owner?.matches('p') && !owner.closest('[role="log"],[role="feed"],[aria-live],[contenteditable],blockquote,aside,nav,footer,[class*="chat" i],[class*="comment" i],[id*="chat" i],[id*="comment" i],[itemprop="comment"]') &&
      !/(?:^|\.)(?:youtube\.com|twitch\.tv|discord\.com|x\.com|twitter\.com|tiktok\.com|bilibili\.com)$/iu.test(host);
    // The context is keyed locally and separately from the text to translate.
    let headingCurrent;
    const heading = !fill && settings.desktop && extensionOn && !priority && page.mode === 'bilingual' &&
      (direction === 'en-zh' || direction === 'ja-zh') && owner?.matches(':is(main > article,body > article,main > article > section,body > article > section) > p') &&
      !settings.glossary.length && !glossary.length && !prose && (source.length >= (direction === 'ja-zh' ? 12 : 60) ||
        (direction === 'en-zh' && source.length >= 28 &&
         /\b(?:their|his|her|its|that|those|this|these|them|then|ones|others|the same|instead|another|former|latter|he|she|they|it|too|either)\b/iu.test(source))) &&
      source.length <= (direction === 'ja-zh' ? 230 : 420) && !source.includes('<i') &&
      !owner.closest('aside,nav,footer,figure,blockquote,[aria-live],[contenteditable],[role="feed"],[role="log"],[class*="chat" i],[class*="comment" i],[itemprop="comment"]')
        ? T.articleHeading(owner, page.blocks, direction, run, check => { headingCurrent = check; }) : '';
    // A current, standalone label may use a separate decoder sequence.
    // It provides no context and cannot join live, form or selection work.
    const label = !priority && !local && !prose && !heading && settings.desktop &&
      ['en-zh','ja-zh'].includes(direction) && !settings.glossary.length && !glossary.length &&
      page.mode === 'bilingual' && source.length >= 10 && source.length <= 230 &&
      owner?.matches('article > blockquote, article > figure > figcaption, aside > :is(h2,h3,h4), aside > :is(ol,ul) > li, body > footer > p, main > :is(p,h1,h2,h3)') &&
      owner.childNodes.length === 1 && owner.firstChild.nodeType === 3 &&
      !owner.closest('[role],[aria-live],form,[contenteditable],[data-private],[data-sensitive],nav,[class*="chat" i],[class*="comment" i],[id*="chat" i],[id*="comment" i],[itemprop="comment"]');
    const pack = !fill && owner && !priority && !local && !prose && !glossary.length && !settings.glossary.length
      ? lineRequest(owner, source, direction, generation, run, heading) : undefined;
    if (hinted && !lineOwners.has(owner)) lineOwners.set(owner, ++lastLineOwner);
    const key = JSON.stringify([direction, local, source, glossary, prose, heading, ...(fill ? ['gap',run] : []),
      ...(pack ? [run, pack.id] : hinted ? [run, lineOwners.get(owner)] : []),
      ...(priority ? ['urgent'] : [])]);
    const block = owner && page.blocks.get(owner);
    // A second reading can use the normal display rules, but it must
    // never create work, change the source key or replace the first answer.
    if (reviewed && (reviewed.key !== key || !reviewed.task || memo.get(key) !== reviewed.task)) return Promise.resolve('');
    let recycled;
    if (block && !reviewed) {
      // A parked copy may have gained a different heading, language or line group.
      if (copy && block.key !== key) throw Object.assign(new Error('cancelled'), {staleBlock: block});
      // Explicit re-observation and line batches invalidate the registration.
      // Simple recycled cards can share the actual outcome, including failure.
      const pending = page.pendingRuns?.get(memo.get(key));
      if (pending && pending.run !== run) memo.delete(key);
      else if (pending?.owner === owner && pending.entry && pending.entry !== block) {
        if (pending.share && !pending.entry.superseded && !pending.waiter?.entry.superseded) recycled = pending;
        else memo.delete(key);
      }
      // Only link a surviving memo hit. Share a dispatch bit, never the task or sender.
      if (copy) {
        const previous = dispatchMark(copy);
        if (!previous.sent && pending && memo.get(key) === pending.task) {
          // A second lost owner can leave parked siblings with different copy
          // records. Link the marks, so an old sibling sees the eventual send.
          pending.dispatchState ??= previous;
          const joined = dispatchMark(pending);
          if (pending.entry) joined.sent = true;
          if (previous !== joined) previous.next = joined;
          copy.dispatchState = joined;
        }
      }
      block.key = key;
      // A replacement can contain several groups. Any one may use its neighbour.
      if (hinted || heading) block.contextual = true;
    }
    // A same-URL edit can change the reference without touching the sentence.
    // Check each consumer separately, including readers of a shared promise.
    let usedHint = hinted && memo.has(key), usedHeading = heading && memo.has(key);
    const inputCurrent = block && !reviewed && !fill && (sourceCurrent || hinted || heading) && ((final = false) =>
      generation === epoch && page.run === run && location.href === page.route && page.blocks.get(owner) === block &&
      (!sourceCurrent || sourceCurrent()) && (!usedHint || termContext() === context) &&
      (!usedHeading || (headingCurrent ? headingCurrent() : final && T.articleHeading(owner, page.blocks, direction, run) === heading)));
    if (!memo.has(key)) {
      // A later intersection must not replay a sibling's failed request or prefix.
      if (copy?.dispatchState?.sent) throw new Error('cancelled');
      let lostHint = false;
      const article = owner && !priority && !local && !glossary.length && !settings.glossary.length &&
        settings.desktop && page.mode === 'bilingual' && ['en-zh','ja-zh'].includes(direction) &&
        owner.matches('article > p, article > section > p') && !prose && !source.includes('<i');
      const parts = article || parallel() && owner && settings.target === 'zh' && ['en-zh','ja-zh'].includes(direction) && !source.includes('<i')
        ? T.articlePieces(source, direction) : owner || priority ? T.readerParts(source, owner && /^(?:en|fr|es|it|pt|de)-/u.test(direction) ? 420 : 230) : T.splitLongText(source, 1500);
      const joined = results => article ? T.joinArticle(results) : results.join(/-(?:zh|ja)$/u.test(direction) ? '' : ' ').trim();
      // Later pieces of a long paragraph may finish first. Show only an unbroken beginning.
      const drafts = [];
      let failed = false;
      const show = onPreview && ((index, value, final) => {
        if (failed) return;
        const previous = drafts[index];
        // Equal partials do not change the visible prefix. An equal final
        // can unlock buffered pieces, and a shorter correction is still new.
        if (previous && previous.value === value && previous.final === final) return;
        drafts[index] = {value, final};
        const shown = [];
        for (let i = 0; drafts[i]; i++) { shown.push(drafts[i].value); if (!drafts[i].final) break; }
        // A final behind a gap changes only the buffered tail. When
        // the gap closes, that earlier piece publishes the whole prefix.
        if (shown.length > index) onPreview(joined(shown));
      });
      const look = !fill && block && parallel() && !priority && !local && !prose && !glossary.length && !settings.glossary.length &&
        settings.target === 'zh' && ['en-zh','ja-zh'].includes(direction) && page.mode === 'bilingual' && !owner.closest(CHATTER)
        ? {direction, run, joined, parts: parts.map(text => ({text}))} : undefined;
      const group = {run, owner, portHandoff, copy};
      if (copy) group.dispatchState = copy.dispatchState;
      const jobs = parts.map((part, index) => schedule(async opener => {
        if (failed || generation !== epoch || !extensionOn || (!priority && owner && (page.run !== run || location.href !== page.route))) {
          throw new Error('cancelled');
        }
        if (copy && document.visibilityState !== 'visible') {
          const error = new Error('cancelled');
          if (!group.entry) error.parkCopy = copy;
          throw error;
        }
        if ((sourceCurrent && !sourceCurrent()) || owner?.isConnected === false || (!priority && owner && ((block && page.blocks.get(owner) !== block) ||
            !automaticPageAllowed(owner, source) || (page.mode === 'bilingual' && blockSource(owner) !== source)))) {
          const error = new Error('cancelled');
          // A queued paragraph may lose its owner before any piece starts.
          // Never replay a dispatched prefix or promote a local-only request.
          const canPromote = parts.length === 1 ? page.mode === 'bilingual' || sourceCurrent
            : page.mode === 'bilingual' && !group.entry;
          if (block && !priority && !local && !fill && canPromote) {
            error.lostOwner = block;
            // Moving an unsent job must not reset a spent port handoff.
            error.portHandoff = portHandoff;
            if (page.mode === 'bilingual') {
              error.copy = copy || {epoch: generation, portHandoff, dispatchState: group.dispatchState};
            }
          }
          if (fill && block && !priority && !local && parts.length === 1 && page.mode === 'bilingual') {
            error.lostFillOwner = block;
          }
          throw error;
        }
        // The engine and native port can avoid emitting every partial token
        // for offscreen prefetch. The final answer always comes through.
        const rect = owner?.getBoundingClientRect();
        const preview = (!index || parallel()) && show && (!rect || rect.top < innerHeight && rect.bottom > 0);
        // Check the same snapshot again after queueing (including visibility and navigation).
        // Queue following paragraphs without waiting for the first DOM repaint.
        // The visible lead starts immediately, without waiting for a pairing partner.
        // A decoder slot never grants permission to send any reference text.
        const follower = parallel() || page.lead || (settings.desktop && page.mode === 'bilingual' &&
          followsParagraph(owner) && (direction === 'en-zh' || direction === 'ja-zh'));
        const excerpt = follower && page.run === run && location.href === page.route && (parallel() || page.blocks.size >= 8) &&
          heading && settings.desktop && !settings.glossary.length && parts.length === 1 &&
          T.articleHeading(owner, page.blocks, direction, run) === heading ? heading : '';
        if (local === 'recover-lead') {
          if (!page.active || !settings.desktop || settings.glossary.length || settings.target !== 'zh' ||
              page.mode !== 'bilingual' || page.blocks.get(owner)?.run !== run || parts.length !== 1 ||
              !T.eligibleLead(owner, page.blocks, run, direction)) throw new Error('cancelled');
          return request(part, direction, false, local, glossary, undefined, prose, run);
        }
        if (hinted && termContext() !== context) lostHint = true;
        if (fill) {
          if (!canFill() || priority || direction === 'zh-ja' || page.blocks.get(owner) !== block || !block.fill ||
              !gapAllowed(owner) || blockSource(owner) !== block.source) throw new Error('cancelled');
          return chrome.runtime.sendMessage({type:'reader-local-fill', pageRun:run, text:part, direction,
            glossary:T.matchingTerms(part,lostHint ? user : glossary), prose})
            .then(reply => {
              if (!reply?.ok) {
                const error = new Error(reply?.error || 'failed');
                if (reply?.error === 'cancelled') error.fillRejected = true;
                throw error;
              }
              return String(reply.text || '').trim();
            });
        }
        if (hinted && !lostHint) usedHint = true;
        if (excerpt) usedHeading = true;
        if (look && excerpt) look.parts[index].heading = excerpt;
        // Never reuse a dispatched prefix, context or private recovery job.
        if (block) {
          group.entry = block;
          if (group.dispatchState) dispatchMark(group).sent = true;
          group.share = parts.length === 1 && page.mode === 'bilingual' && !priority && !local &&
            !inputCurrent && !fill && !pack && !glossary.length && !settings.glossary.length;
        }
        const response = request(part, direction, priority, local, lostHint ? user : glossary, preview ? value => {
          if (generation === epoch && extensionOn && (!inputCurrent || inputCurrent())) show(index, value, false);
        } : undefined, prose,
          parallel() ? !priority && owner && page.run === run && location.href === page.route && !owner.closest(CHATTER) ? run : undefined :
          !priority && (follower || opener) && page.run === run && location.href === page.route && page.blocks.size >= 8 &&
          ((label && parts.length === 1 && !excerpt && !settings.glossary.length && settings.desktop && owner.childNodes.length === 1) ||
          (((owner?.matches('p') && (part.length >= 60 ||
           (settings.desktop && direction === 'en-zh' && !settings.glossary.length && !glossary.length &&
            part.length >= 10 && owner.matches('article > p, article > section > p') &&
            !owner.querySelector('input,button,textarea,a,[contenteditable]')) ||
           (direction === 'ja-zh' && !glossary.length && (part.length >= 24 || (part.length >= 12 && settings.desktop && !settings.glossary.length && owner.matches(':is(main > article,body > article,main > article > section,body > article > section) > p') && !owner.querySelector('a,button,input,textarea')))))) ||
           (settings.desktop && ['ja-zh', 'en-zh'].includes(direction) && !settings.glossary.length && !glossary.length &&
            part.length >= 10 && part.length <= 230 && owner?.matches(':is(article,article > section) > :is(h1,h2,h3)') && !owner.querySelector('a,button,input,textarea'))) &&
          !owner.closest('[role="log"],[role="feed"],[aria-live],[contenteditable],aside,nav,footer,blockquote,[class*="chat" i],[class*="comment" i],[itemprop="comment"]'))) ? run : undefined, excerpt, !priority && !index && !!page.opening?.has(owner),
          owner && (() => !failed && page.active && page.run === run && location.href === page.route &&
            (!copy || document.visibilityState === 'visible') &&
            page.blocks.get(owner) === block && block?.state === 'busy' && automaticPageAllowed(owner, source) &&
            (page.mode !== 'bilingual' || blockSource(owner) === source) && (!inputCurrent || inputCurrent())),
          group.share ? group : undefined,
          page.manual && block?.gap && block.gap.element === owner && page.generation === generation && top &&
          !priority && !local && !copy && !portHandoff &&
          !prose && !glossary.length && !settings.glossary.length && settings.desktop && settings.target === 'zh' &&
          page.mode === 'bilingual' && document.visibilityState === 'visible' && parts.length === 1 &&
          part === source && part.length < 150 && ['en-zh','ja-zh'].includes(direction) &&
          owner.matches(':is(article,article > section) > :is(p,h1,h2,h3)') && !owner.closest(CHATTER) &&
          !owner.closest('form,[role],nav,aside,footer,blockquote') && owner.childNodes?.length === 1 && owner.firstChild.nodeType === 3 &&
          T.directionFor(source, settings.target, owner.closest('[lang]')?.lang || pageLang()) === direction ? run : undefined);
        return preview && parts.length > 1 ? response.then(value => {
          if (generation === epoch && extensionOn && (!inputCurrent || inputCurrent())) show(index, value, true);
          return value;
        }) : response;
      }, priority, owner, part.length,
        (label && parts.length === 1) ||
        !priority && ['en-zh', 'ja-zh'].includes(direction) && settings.desktop && page.mode === 'bilingual' &&
        owner?.matches(':is(article,article > section) > :is(p,h1,h2,h3)') && parts.length === 1 &&
        !owner.querySelector('input,button,textarea,a,[contenteditable]') && !prose &&
        !owner.closest('[role],[aria-live],[contenteditable],form,aside,nav,footer,blockquote,[class*="chat" i],[class*="comment" i],[itemprop="comment"]') &&
        part.length >= 10 && part.length <= 420 && !glossary.length && !settings.glossary.length, parts.length === 1 ? pack : undefined, key, priority && local === true, group));
      // A retry can reuse the same entry while earlier pieces are still in flight.
      // Close only this attempt before the scheduler refills a released slot.
      if (jobs.length > 1) for (const job of jobs) job.catch(() => { failed = true; });
      const task = group.task = Promise.all(jobs)
        .then(values => {
          if (block) page.pendingRuns.delete(task);
          if (look && settings.review && page.active && page.run === run && generation === epoch &&
              page.route === location.href && memo.get(key) === task && page.blocks.get(owner) === block) {
            look.parts.forEach((part, index) => { part.value = values[index]; });
            rememberLook(key, look);
          }
          const result = joined(values);
          // Only a fully resolved request can be reissued after cache eviction.
          // Keep no copy of the source, translation or node in this weak index.
          if (group.dispatchState && !lostHint && memo.get(key) === task) {
            (page.completedMarks ??= new WeakMap()).set(task, dispatchMark(group));
          }
          return result;
        });
      if (block) (page.pendingRuns ??= new WeakMap()).set(task, group);
      task.catch(() => { if (memo.get(key) === task) memo.delete(key); });
      if (hinted) task.then(() => {
        if (lostHint && memo.get(key) === task) memo.delete(key);
      }, () => {});
      memo.set(key, task);
      if (memo.size > 3000) {
        const oldest = memo.keys().next().value;
        const completed = page.completedMarks?.get(memo.get(oldest));
        if (completed) completed.sent = false;
        memo.delete(oldest);
      }
    } else if (!reviewed && owner && !priority && queue.length) {
      const task = memo.get(key);
      if (page.copies) {
        if (!page.copies.has(task)) page.copies.set(task, new Set());
        page.copies.get(task).add(owner);
      } else {
        let joined = false;
        for (const job of queue) if (job.group?.task === task && job.owner !== owner) {
          (job.shared ||= new Set()).add(owner);
          job.initial ||= block?.initial;
          joined = true;
        }
        if (joined) reorderPending();
      }
    }
    // Apply only after the engine has validated every part. Keep the memo
    // and interactive/selection requests independent of the display style.
    let task = reviewed ? Promise.resolve(reviewed.value) : memo.get(key);
    if (recycled) {
      // A virtual list can recycle the same sender many times before a reply.
      // Keep one listener on the shared task and retire only its former waiter.
      if (recycled.waiter) recycled.waiter.reject(new Error('cancelled'));
      else task.then(
        value => recycled.waiter.resolve(value),
        error => recycled.waiter.reject(error));
      task = new Promise((resolve, reject) => {
        recycled.waiter = {entry: block, resolve, reject};
      });
    }
    if (inputCurrent) {
      const check = () => {
        if (!inputCurrent(true)) throw Object.assign(new Error('cancelled'), {staleBlock: block});
      };
      task = task.then(value => { check(); return value; }, error => { check(); throw error; });
    }
    if (!owner || page.mode !== 'bilingual' || priority || prose || !settings.desktop || settings.target !== 'zh' ||
        settings.glossary.length || glossary.length || !owner.matches(':is(main > article,body > article,main > article > section,body > article > section) > p') ||
        source.length > (direction === 'ja-zh' ? 230 : 420) ||
        owner.closest('[role],[aria-live],[contenteditable],aside,nav,footer,blockquote,[class*="chat" i],[class*="comment" i],[itemprop="comment"]') ||
        !['en-zh','ja-zh'].includes(direction)) return task;
    return task.then(value => {
      if (generation !== epoch || !extensionOn || !owner.isConnected || page.run !== run ||
          location.href !== page.route) throw new Error('cancelled');
      if (settings.glossary.length || owner.firstChild?.nodeType !== 3 || owner.firstChild.nodeValue.trim() !== source ||
          [...owner.childNodes].slice(1).some(n => n.nodeType !== 1 || !n.matches('span.vlr-tr[data-vlr]'))) return value;
      const report = direction === 'ja-zh' && value.includes('我') && T.reportedAction(owner, page.blocks, run);
      if (report && block) block.contextual = true;
      return T.fluentProse(value, source, direction, report);
    });
  }

  // Marks contain no request or DOM references. Only unsent roots can link.
  function dispatchMark(holder) {
    let mark = holder.dispatchState || {sent: false};
    while (mark.next) {
      if (mark.next.next) mark.next = mark.next.next;
      mark = mark.next;
    }
    holder.dispatchState = mark;
    return mark;
  }

  // ---------- shared floating UI (shadow DOM so site styles do not leak in) ----------
  let ui;
  function uiRoot() {
    if (ui?.host.isConnected) return ui;
    const hostEl = document.createElement('vocalume-reader-ui');
    hostEl.setAttribute('data-vlr', '');
    const shadow = hostEl.attachShadow({mode: 'closed'});
    shadow.innerHTML = `<style>
      :host{all:initial;display:contents}
      :host([data-reader-toolbar]){display:block!important;box-sizing:border-box;min-width:0;flex:0 0 auto;grid-column:1/-1}
      :host([data-reader-toolbar]) .pill{position:relative;inset:auto;z-index:auto;margin:8px auto;width:fit-content;max-width:calc(100% - 8px)}
      @media (min-width: 720px){
        :host([data-reader-toolbar]) .pill{margin-block:0;box-shadow:0 1px 4px rgba(15,23,42,.12)}
      }
      .pill.above{bottom:auto;top:12px}
      .pill{box-sizing:border-box;position:fixed;right:16px;bottom:16px;z-index:2147483646;display:flex;align-items:center;gap:6px;flex-wrap:wrap;max-width:min(560px,calc(100vw - 32px));
        font:13px/1.4 system-ui,-apple-system,"Segoe UI","PingFang TC","Noto Sans TC",sans-serif;color:#262626;background:#fff;border:1px solid #bcbcbc;border-radius:6px;padding:6px 8px;box-shadow:0 6px 24px rgba(15,23,42,.18)}
      .pill[hidden]{display:none}
      .brand{font-weight:700;color:#0165dd;margin-right:2px}
      .msg{padding:0 4px}
      button,label{font:inherit;color:inherit}
      button{border:1px solid #bcbcbc;background:#f7f7f7;border-radius:5px;padding:3px 8px;cursor:pointer}
      button:hover{background:#e2e2e2}
      button.primary{background:#0165dd;border-color:#0165dd;color:#fff}
      label{display:flex;align-items:center;gap:4px;cursor:pointer}
      .x{border:0;background:transparent;font-size:16px;line-height:1;padding:2px 6px}
      .bubble{box-sizing:border-box;overflow-wrap:anywhere;position:fixed;z-index:2147483647;max-width:min(420px,calc(100vw - 24px));max-height:50vh;overflow:auto;background:#fff;color:#262626;border:1px solid #bcbcbc;border-radius:6px;
        box-shadow:0 10px 30px rgba(15,23,42,.22);padding:10px 12px;font:15px/1.6 system-ui,-apple-system,"PingFang TC","Noto Sans TC","Hiragino Sans",sans-serif;white-space:pre-wrap;overflow-wrap:anywhere}
      .bubble .bar{display:flex;gap:6px;justify-content:flex-end;margin-top:8px;font-size:12px}
      .bubble .src{color:#595959;font-size:12px;margin-bottom:6px;max-height:6.4em;overflow:auto}
      .fab{position:fixed;z-index:2147483647;width:28px;height:28px;border-radius:50%;border:0;background:#0165dd;color:#fff;font:700 13px/28px system-ui,sans-serif;padding:0;text-align:center;box-shadow:0 3px 10px rgba(1,101,221,.4);cursor:pointer}
      @media (prefers-color-scheme: dark){.brand{color:#98c5ff}.pill,.bubble{background:#2d2d2d;color:#e2e2e2;border-color:#505050}button{background:#242424;border-color:#505050}button:hover{background:#505050}.bubble .src{color:#bcbcbc}}
    button:focus-visible,input:focus-visible{outline:2px solid currentColor;outline-offset:2px}input{accent-color:#0165dd}
    </style><div class="pill" hidden></div>`;
    (document.body || document.documentElement).append(hostEl);
    ui = {host: hostEl, shadow, pill: shadow.querySelector('.pill')};
    return ui;
  }
  let pillOwner = '';
  function showPill(owner, build) {
    const {pill,host: container} = uiRoot();
    const toolbar = owner === 'page';
    if (toolbar && !container.hasAttribute('data-reader-toolbar')) {
      const body = document.body;
      // Keep controls in flow, leaving text and fields unobstructed.
      // Avoid inserting a sibling into a horizontal flex row.
      if (body && !(/flex/.test(getComputedStyle(body).display) && getComputedStyle(body).flexDirection.startsWith('row')))
        body.prepend(container);
    }
    container.toggleAttribute('data-reader-toolbar', toolbar);
    pill.classList.remove('above');
    pillOwner = owner;
    pill.replaceChildren();
    const brand = document.createElement('span');
    brand.className = 'brand'; brand.textContent = 'VocaLume';
    pill.append(brand, ...build());
    const close = button('×', () => {
      if (owner === 'page') page.dismissed = true;
      if (owner === 'selection') { selectionGeneration++; selectionAnchor = null; }
      pill.hidden = true;
      if (owner === 'manga') clearManga();
    });
    close.className = 'x'; close.title = t('關閉');
    pill.append(close);
    pill.hidden = false;
    if (owner === 'selection' && selectionAnchor?.getBoundingClientRect().bottom > pill.getBoundingClientRect().top - 8)
      pill.classList.add('above');
  }
  const hidePill = owner => {
    if (!ui || pillOwner !== owner) return;
    ui.pill.hidden = true;
    ui.host.removeAttribute('data-reader-toolbar');
    if (!ui.shadow.querySelector('.fab,.bubble')) ui.host.remove();
  };
  function button(label, onClick, primary = false) {
    const element = document.createElement('button');
    element.type = 'button'; element.textContent = label;
    if (primary) element.className = 'primary';
    element.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); onClick(event); });
    return element;
  }
  function message(text) {
    const span = document.createElement('span');
    span.className = 'msg'; span.textContent = text;
    return span;
  }

  // ---------- in-place replacement ----------
  // The translation is written into the page's own text nodes. Links and emphasis travel with it
  // as <i1>…</i1>, so they end up around the right words and keep working.
  const UNTOUCHED = 'script,style,noscript,template,svg,math,textarea,select,button,iframe,[contenteditable]:not([contenteditable="false"]),[data-vlr]:not([data-vlr-seg]),.vlr-tr';
  const KEPT = 'code,kbd,samp,[translate="no"],.notranslate';
  const GROUP_BREAKS = new Set(['BR','BUTTON','INPUT','TEXTAREA','SELECT','IFRAME']);
  const INLINE_DISPLAY = /^(?:inline$|contents|ruby)/u;
  function blockOf(element) {
    while (element?.parentElement && INLINE_DISPLAY.test(getComputedStyle(element).display)) element = element.parentElement;
    return element;
  }
  /** Text nodes under `root` (inside `range` when given), one group per paragraph or <br> line. */
  function textGroups(root, range) {
    const groups = [];
    let block = null, group = null;
    const add = node => {
      const parent = node.parentElement;
      if (!parent || parent.closest(UNTOUCHED) || !parent.getClientRects().length) return;
      const keep = parent.closest(KEPT);
      // Keep protected inline elements in the sentence as opaque positions.
      // Never include their contents in a model request. A nested boundary
      // that cannot be represented at this level ends the current run.
      if (keep && (keep.parentElement !== blockOf(keep) || range)) { group = null; return; }
      const start = range && node === range.startContainer ? range.startOffset : 0;
      const end = range && node === range.endContainer ? range.endOffset : node.nodeValue.length;
      if (end <= start) return;
      const owner = blockOf(parent.closest('ruby') || parent);
      if (!group || owner !== block) { group = []; groups.push(group); block = owner; }
      // Furigana belongs to the original words, so it goes away with them.
      group.push({node, parent, block, host: block.parentNode, start, end, original: node.nodeValue, keep,
        before: node.previousSibling, after: node.nextSibling,
        text: keep || parent.closest('rt,rp') ? '' : node.nodeValue.slice(start, end)});
    };
    if (root.nodeType === 3) add(root);
    else {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === 1) {
          // An excluded control still separates the words on its two sides.
          if (GROUP_BREAKS.has(node.tagName)) group = null;
        } else if (!range || range.intersectsNode(node)) add(node);
      }
    }
    return groups.filter(slots => slots.some(slot => slot.text.trim()));
  }
  /** Splits one group into plain runs and inline elements, and writes the text to translate. */
  function layoutGroup(slots) {
    const words = slots.filter(slot => slot.keep || slot.text.trim());
    let base = words[0].node.parentElement;
    while (!words.every(slot => base.contains(slot.node))) base = base.parentElement;
    if (base.tagName === 'RUBY') base = base.parentElement;
    const gaps = [[]], tags = [];
    for (const slot of slots) {
      if (!base.contains(slot.node)) continue;
      let child = slot.node;
      while (child.parentNode !== base) child = child.parentNode;
      if (child.nodeType === 3 || child.tagName === 'RUBY' || !child.textContent.trim()) { gaps[gaps.length - 1].push(slot); continue; }
      if (tags[tags.length - 1]?.element !== child) { tags.push({element: child, before: child.previousSibling, after: child.nextSibling, slots: [], keep: child.matches(KEPT)}); gaps.push([]); }
      tags[tags.length - 1].slots.push(slot);
    }
    const textOf = list => list.map(slot => slot.text).join('');
    const tagText = tag => tag.keep ? 'X' : textOf(tag.slots);
    const pre = /^(?:pre|break)/u.test(getComputedStyle(base).whiteSpace);
    const tidy = text => (pre ? text : text.replace(/\s+/gu, ' ')).trim();
    const source = tidy(gaps.map((gap, index) => textOf(gap) + (tags[index] ? `<i${index + 1}>${tagText(tags[index])}</i${index + 1}>` : '')).join(''));
    return {slots, base, host: base.parentNode, gaps, tags, source, plain: T.stripTags(source)};
  }
  /** Puts `elements` (siblings) into a new order without disturbing anything between them. */
  function arrange(elements, order) {
    if (elements.every((element, index) => element === order[index])) return;
    const marks = elements.map((element, index) => {
      if (element === order[index]) return null;
      const mark = document.createComment('');
      element.before(mark);
      return mark;
    });
    order.forEach((element, index) => {
      const mark = marks[index];
      if (!mark) return;
      // Keep focus on the same link where atomic moves are supported.
      if (element.isConnected && typeof mark.parentNode.moveBefore === 'function' && element.contains(document.activeElement)) {
        mark.parentNode.moveBefore(element, mark);
        mark.remove();
      } else mark.replaceWith(element);
    });
  }
  function writeSlots(slots, text) {
    const target = slots.reduce((best, slot) => (slot.text.trim().length > (best?.text.trim().length ?? -1) && slot.text ? slot : best), null) || slots[0];
    for (const slot of slots) slot.node.nodeValue = slot.written = slot.original.slice(0, slot.start) + (slot === target ? text : '') + slot.original.slice(slot.end);
    if (target) target.length = text.length;
  }
  function partlyCovered({slots, tags}) {
    if (slots.some(slot => slot.start > 0 || slot.end < slot.original.length)) return true;
    // A range may cover an entire text node but only part of its link.
    // Check the two paths to the tag without reading unselected siblings.
    const edge = (node, element, key) => {
      while (node !== element) {
        if (!node.parentNode || node.parentNode[key] !== node) return false;
        node = node.parentNode;
      }
      return true;
    };
    return tags.some(tag => !edge(tag.slots[0].node, tag.element, 'firstChild') ||
      !edge(tag.slots.at(-1).node, tag.element, 'lastChild'));
  }
  // An SPA can move a still-connected text node or an entire link without
  // changing its text. Ownership must survive both the reply and undo.
  const sameSlot = slot => slot.node.parentElement === slot.parent &&
    slot.block.parentNode === slot.host && (slot.parent === slot.block || slot.block.contains(slot.node));
  function originalLayout({slots, tags, base, host}) {
    return base.parentNode === host && slots.every(slot => slot.node.isConnected && sameSlot(slot) &&
        slot.node.nodeValue === slot.original && slot.node.previousSibling === slot.before && slot.node.nextSibling === slot.after) &&
      tags.every(tag => tag.element.parentNode === base && tag.element.previousSibling === tag.before &&
        tag.element.nextSibling === tag.after && tag.slots.every(slot => tag.element.contains(slot.node)));
  }
  function applySwap(layout, translated) {
    const {slots, base, gaps, tags} = layout;
    if (!originalLayout(layout)) return null;
    const parsed = T.parseTagged(translated, tags.length);
    const elements = tags.map(tag => tag.element);
    const order = parsed?.tags.map(tag => elements[tag.id - 1]);
    // An element that is only partly selected cannot move: its other half would move too.
    const moved = order?.some((element, index) => element !== elements[index]);
    if (tags.length && (!parsed || (moved && partlyCovered(layout)))) return null;
    const swap = {base, host: layout.host, slots: gaps.concat(tags.map(tag => tag.slots)).flat(), elements, order: parsed ? order : elements, created: [], translated: T.stripTags(translated)};
    const first = slots.find(slot => slot.text.trim()), last = slots.findLast(slot => slot.text.trim());
    const lead = /^\s*/u.exec(first.text)[0], trail = /\s*$/u.exec(last.text)[0];
    if (parsed) {
      parsed.gaps[0] = lead + parsed.gaps[0].trimStart();
      parsed.gaps[tags.length] = parsed.gaps[tags.length].trimEnd() + trail;
      arrange(elements, order);
      // Compare the site's neighbours after our temporary gaps are removed.
      if (moved) swap.positions = order.map(element => ({element, before: element.previousSibling, after: element.nextSibling}));
      gaps.forEach((gap, index) => {
        const text = parsed.gaps[index];
        if (gap.length) { writeSlots(gap, text); return; }
        if (!text) return;
        const node = document.createTextNode(text);
        if (order[index]) order[index].before(node); else order[index - 1].after(node);
        swap.created.push({node, written: text, parent: base});
      });
      for (const {id, text} of parsed.tags) {
        const tag = tags[id - 1];
        if (tag.keep) for (const slot of tag.slots) slot.written = slot.original;
        else writeSlots(tag.slots, text.trim());
      }
    } else writeSlots(swap.slots, lead + swap.translated.trim() + trail);
    return swap;
  }
  const swapIntact = (swap, live) => swap.base.parentNode === swap.host &&
    swap.slots.every(slot => (!live || slot.node.isConnected) && sameSlot(slot) && slot.node.nodeValue === slot.written) &&
    swap.created.every(({node, written, parent}) => node.parentNode === parent && node.nodeValue === written);
  const swapAlive = swap => swapIntact(swap, true);
  function restoreSwap(swap) {
    if (swap.base.parentNode !== swap.host) return;
    // Never reorder a site's edited links, even if their relative order
    // happens to match ours. Unedited slots can still be restored separately.
    // Virtual tables can detach an entire row before undo. Its cell and
    // links must still belong together, but need not be in the document.
    const intact = swapIntact(swap, false);
    for (const {node, written, parent} of swap.created) {
      if (node.parentNode === parent && node.nodeValue === written) node.remove();
    }
    // Move elements back only while they still stand in the order this swap gave them.
    const parent = swap.elements[0]?.parentNode;
    const samePositions = !swap.positions || swap.positions.every(({element, before, after}) =>
      element.previousSibling === before && element.nextSibling === after);
    const untouched = intact && samePositions && parent === swap.base && swap.order.every((element, index, all) => element.parentNode === parent &&
      (!index || all[index - 1].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));
    if (untouched) arrange(swap.order, swap.elements);
    for (const slot of swap.slots) if (!slot.keep && sameSlot(slot) && slot.node.nodeValue === slot.written) slot.node.nodeValue = slot.original;
  }
  /** Translates one group and replaces it. Resolves null when it needs no translation. */
  async function swapGroup(slots, options) {
    const layout = layoutGroup(slots);
    const lang = layout.base.closest('[lang]')?.lang || pageLang();
    // Other BR groups can already be translated. Validate this group's own slots.
    const sourceCurrent = options.owner && (() => originalLayout(layout));
    const config = {...options, lang, plain: layout.plain, sourceCurrent};
    let translated;
    // An unbalanced response must never empty or repurpose an interactive link.
    // Preserve each boundary and translate its text in place on a failed alignment.
    if (layout.tags.length) {
      const aligned = layout.source.length <= 230
        ? await translate(layout.source, config).catch(error => {
          // The transport already retried queue pressure. Splitting an
          // overloaded or cancelled request would amplify it per inline tag.
          if (options.cancelled?.() || /^(?:TRANSLATION_DISABLED|cancelled|reload)$|queue is full|context invalidated/iu.test(error?.message || '')) throw error;
          return '';
        }) : '';
      if (options.cancelled?.()) return null;
      const parsed = T.parseTagged(aligned, layout.tags.length);
      const valid = parsed && parsed.tags.every((tag, index) => layout.tags[tag.id - 1].keep
        ? tag.id === index + 1 && tag.text.trim() === 'X' : tag.text.trim());
      // Moving a partial selection would also move unselected text. Keep
      // each translated label by ID and translate only the original gaps.
      const pinned = valid && parsed.tags.some((tag, index) => tag.id !== index + 1) && partlyCovered(layout);
      if (valid && !pinned) translated = aligned;
      else {
        if (!originalLayout(layout)) return null;
        const fragment = async slots => {
          const original = slots.map(slot => slot.text).join('');
          if (!original.trim() || options.cancelled?.()) return original;
          if (pinned && !T.isTranslatable(original)) return original;
          const value = await translate(original, pinned ? config : {...options, lang, sourceCurrent});
          return value ? original.replace(original.trim(), () => value) : original;
        };
        const gaps = await Promise.all(layout.gaps.map(fragment));
        if (options.cancelled?.() || !originalLayout(layout)) return null;
        const tags = pinned
          ? layout.tags.map((tag, i) => parsed.tags.find(item => item.id === i + 1).text)
          : await Promise.all(layout.tags.map(tag => tag.keep ? '' : fragment(tag.slots)));
        translated = gaps.map((gap,i) => gap + (i < tags.length ? `<i${i+1}>${tags[i]}</i${i+1}>` : '')).join('');
      }
    } else translated = await translate(layout.source, config);
    if (!translated || translated === layout.source || options.cancelled?.()) return null;
    const swap = applySwap(layout, translated);
    if (swap) options.applied?.push(swap);
    return swap;
  }

  // ---------- whole page and web novels ----------
  const BLOCK_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'DD', 'DT', 'TD', 'TH', 'FIGCAPTION', 'CAPTION', 'SUMMARY', 'LEGEND', 'LABEL']);
  const CONTAINER_TAGS = new Set(['DIV', 'SECTION', 'ARTICLE', 'MAIN', 'ASIDE', 'HEADER', 'FOOTER', 'NAV', 'UL', 'OL', 'DL', 'TABLE', 'TBODY', 'THEAD', 'TR', 'FORM', 'FIGURE', 'DETAILS', 'FIELDSET', 'CENTER']);
  const SKIP_SELECTOR = 'script,style,noscript,template,svg,math,code,pre,kbd,samp,textarea,input,select,button,iframe,canvas,video,audio,[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"],[translate="no"],.notranslate,[data-vlr],vocalume-reader-ui,vocalume-reader-layer,.jtl-social-translation,.jtl-social-controls';
  // Reading areas of popular web-novel sites: translated first and always included.
  const NOVEL_BODIES = [
    '.js-novel-text', '#novel_honbun', '#novel_p', '#novel_a', '.p-novel__body', '.novel_subtitle', '.p-novel__title', // 小説家になろう / ノクターン
    '.widget-episodeBody', '.widget-episodeTitle', // カクヨム
    '#honbun', '#maegaki', '#atogaki', // ハーメルン
    '#novelBody', '.novel-body', '.episode-title', // アルファポリス
    '[class*="novel-content" i]', '[class*="NovelContent" i]', '.read-content', '.chapter-content', '#chaptercontent', '#content.showtxt', '.txt_cont', // pixiv / Chinese & Korean novel sites
    '.entry-content', '.post-content', 'article'
  ];
  const isBlockish = element => BLOCK_TAGS.has(element.tagName) || CONTAINER_TAGS.has(element.tagName);
  function hasBlockChild(element) {
    let breaks = 0;
    for (const child of element.children) {
      if (child.hasAttribute('data-vlr')) continue;
      if (isBlockish(child)) return true;
      if (child.tagName === 'BR') breaks++;
    }
    // Lines separated by <br> (common on novel sites) are translated line by line.
    return breaks >= 2 && elementLength(element) > 40;
  }
  const elementLength = element => (element.textContent || '').length;
  function directText(element) {
    for (const node of element.childNodes) if (node.nodeType === 3 && node.nodeValue.trim()) return true;
    return false;
  }
  function standaloneInline(element) {
    return element.matches('a,span,[role="heading"],[role="listitem"]') &&
      !element.closest('button,pre,code,ruby') && !element.querySelector('p,div,section,li');
  }
  // A recycled shell can receive empty rows first and move its text in a
  // later delivery. Do not retire a label still owned by an inline child.
  function hasOnlyRows(element) {
    if (!hasBlockChild(element)) return false;
    let found = false;
    for (const node of element.childNodes) {
      if (node.nodeType === 3 && node.nodeValue.trim()) return false;
      if (node.nodeType !== 1 || node.hasAttribute('data-vlr')) continue;
      if (!node.firstChild) continue;
      if (!isBlockish(node)) {
        // Decoration owns no text. Keep labels the walker cannot claim on their own.
        const text = T.elementText(node);
        if (text && (!standaloneInline(node) || !T.isTranslatable(text) || node.querySelector(deniedPageArea))) return false;
        continue;
      }
      if (!found && !node.matches(SKIP_SELECTOR) && !node.matches(deniedPageArea) && T.elementText(node)) found = true;
    }
    return found;
  }
  // Only the next observer delivery owns these moves. Track the actual
  // nodes, since a site can append more text in the very same microtask.
  let splitMoves = null;
  function splitMutation(record, moves) {
    if (record.type !== 'childList') return false;
    const {target, addedNodes, removedNodes} = record;
    if (!removedNodes.length) {
      for (const node of addedNodes) {
        if (moves.get(node) !== target || node.parentNode !== target) return false;
      }
      return addedNodes.length > 0;
    }
    if (addedNodes.length) return false;
    // Before: host -> text. After: host -> segment -> text.
    for (const node of removedNodes) {
      const segment = moves.get(node);
      if (!segment || moves.get(segment) !== target || node.parentNode !== segment ||
          segment.parentNode !== target) return false;
    }
    return true;
  }
  /** Splits very long <br>-separated text (common on novel sites) into translatable spans. */
  function splitBreaks(element) {
    const segments = [];
    let run = [];
    const flush = () => {
      if (run.some(node => (node.textContent || '').trim())) {
        const span = document.createElement('span');
        span.setAttribute('data-vlr-seg', '');
        splitSegments.add(span);
        if (page.active && page.mutations) {
          splitMoves ||= new WeakMap();
          splitMoves.set(span, element);
          for (const node of run) splitMoves.set(node, span);
        }
        run[0].before(span);
        span.append(...run);
        segments.push(span);
      }
      run = [];
    };
    for (const node of [...element.childNodes]) {
      // A later SPA append may leave direct text beside registered spans.
      // Wrapping both hides the new text behind a nested data-vlr-block.
      if (node.nodeType === 1 && (node.tagName === 'BR' || isBlockish(node) ||
          node.hasAttribute('data-vlr-seg') || node.hasAttribute('data-vlr-block') || node.hasAttribute('data-vlr'))) flush();
      else run.push(node);
    }
    flush();
    return segments;
  }

  const page = {active: false, mode: 'bilingual', blocks: new Map(), done: 0, failed: 0, pending: 0, skipped: 0, scanned: false, startedAt: 0, error: '', slowTimer: 0, observer: null, mutations: null, scanTimer: 0};
  // Apply to automatic page requests only. Do not inspect the contents of controls.
  const restrictedBlock = '[hidden],[inert],[aria-hidden="true" i],[data-private],[data-personal],[data-sensitive],[data-secret],[data-nosnippet],[data-no-translate],[contenteditable]:not([contenteditable="false"]),input,textarea,select,[role="textbox" i]';
  const restrictedText = /(?:[\p{L}\d._%+-]+@[\p{L}\d.-]+\.[\p{L}]{2,}|(?:\d[ -]?){13,19}\b|(?:暗証番号|認証コード|口座番号|パスワード|マイナンバー|身分證字號|驗證碼|登入密碼)|(?:password|passcode|security code|account number|secret key|access token|recovery phrase|verification code)\s*(?:is\b|[=:：]|\d))/iu;
  // Restrict only automatic requests. Normalize a temporary inspection copy,
  // never the source, the cache key or the text rendered on the page.
  const extraSecret = /(?:\b(?:one[- ]time (?:code|pin|password)|verification (?:pin|number)|access code|temporary (?:password|pin)|recovery code|passphrase)\b\s*(?:is\b|[=:]|\p{Nd})|\b(?:pin|otp|cvv|cvc)\b\s*(?:[=:]|(?:is\s+)?\p{Nd})|(?:\p{Nd}[ \u00a0\-–‑]?){13,19}(?!\p{Nd}))/iu;
  const codeLabel = /(?:パスコード|ワンタイム(?:コード|パスワード)|確認番号|セキュリティコード|認証番号|使い捨てパスワード|復旧コード|一次性(?:密碼|密码|驗證碼|验证码)|動態密碼|动态密码|身分证字号|身份证号|验证码|登入密码|登录密码)\s*(?:は|が|為|为|是)?\s*(?:[＝=：:]|\p{Nd}|[a-z-]{0,8}\p{Nd}|[〇零一二三四五六七八九]{4,})/iu;
  function privateText(text) {
    if (restrictedText.test(text) || extraSecret.test(text) || codeLabel.test(text)) return true;
    if (!/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\uff01-\uffef]/u.test(text)) return false;
    const copy = text.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, '');
    return restrictedText.test(copy) || extraSecret.test(copy) || codeLabel.test(copy);
  }
  function concealedText(el, css) {
    if (Number(css.opacity) <= .01 || /opacity\(\s*0(?:\.0+)?%?\s*\)/iu.test(css.filter)) return true;
    if (css.display !== 'contents' && css.clip !== 'auto' &&
        /^rect\(0px,? 0px,? 0px,? 0px\)$/u.test(css.clip)) return true;
    if (/^inset\((?:50%|100%)\)$/u.test(css.clipPath)) return true;
    if (css.display !== 'contents' && /^(?:hidden|clip)$/u.test(css.overflow) &&
        parseFloat(css.width) <= 1 && parseFloat(css.height) <= 1) return true;
    if (parseFloat(css.fontSize) < 1 && [...el.childNodes].some(child =>
        child.nodeType === 3 && child.nodeValue.trim())) return true;
    return [css.color, css.webkitTextFillColor].some(color =>
      /(?:rgba\([^)]*,\s*|\/\s*)0(?:\.0+)?%?\s*\)$/iu.test(color));
  }

  // A TreeWalker does not filter its root. Novel scans can start below an opt-out.
  const deniedPageArea = restrictedBlock + ',[translate="no" i],.notranslate,form,[autocomplete],dialog,[role="dialog" i]';
  function deniedPageRoot(node) {
    return !node || node.ownerDocument?.designMode === 'on' || node.isContentEditable || !!node.closest(deniedPageArea);
  }
  function automaticPageAllowed(node, text, stableLeaf = false) {
    if (!node?.isConnected || deniedPageRoot(node) || privateText(text)) return false;
    // A queued replacement or a port retry carries one fragment. A label
    // in a different BR group can make the whole paragraph private.
    if (page.mode === 'replace' && page.blocks.get(node)?.state === 'busy') {
      const live = blockSource(node);
      if (!live || privateText(live)) return false;
    }
    // A plain block was checked on admission. Its translated span is ours.
    // Always check the current opt-outs above and any site-owned descendants below.
    if (stableLeaf === true && (!node.childElementCount ||
        (node.childElementCount === 1 && node.firstElementChild === page.blocks.get(node)?.output &&
         node.firstElementChild?.hasAttribute('data-vlr'))) &&
        node.checkVisibility?.({opacityProperty:true, visibilityProperty:true}) !== false) return true;
    // A stylesheet can react to another attribute. A boxless root can still be display:contents.
    const readable = el => {
      const css = getComputedStyle(el);
      if (concealedText(el, css) || css.display === 'none' || css.visibility !== 'visible' || css.contentVisibility === 'hidden' ||
          Number(css.opacity) === 0 || (css.webkitTextSecurity && css.webkitTextSecurity !== 'none')) return false;
      if (css.display !== 'contents' && el.checkVisibility &&
          !el.checkVisibility({opacityProperty:true, visibilityProperty:true})) return false;
      return ![css.color, css.webkitTextFillColor].some(color => /transparent|rgba\([^)]*,\s*0(?:\.0+)?\)$/iu.test(color));
    };
    if (!readable(node)) return false;
    for (const el of node.querySelectorAll('*')) {
      if (el.closest('[data-vlr],.jtl-social-translation,.jtl-social-controls,rt,rp')) continue;
      if (el.matches(deniedPageArea) || el.isContentEditable) return false;
      if (el.firstChild && !readable(el)) return false;
    }
    return true;
  }
  function collectBlocks(root = document.body) {
    if (deniedPageRoot(root) || root.closest('[data-vlr-block]')) return [];
    const found = [];
    const claimed = new WeakSet();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      // A registered block owns its entire subtree. updateBlocks detaches it
      // before rescanning a real edit. Do not walk every old link and label.
      acceptNode: element => element.hasAttribute('data-vlr-block') || element.matches(SKIP_SELECTOR) ||
        element.matches(deniedPageArea) || element.isContentEditable ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    for (let element = walker.currentNode; element; element = walker.nextNode()) {
      if (element.nodeType !== 1 || element === root && root === document.body) continue;
      if (element.closest('[data-vlr-block]') || element.closest('[contenteditable]:not([contenteditable="false"])')) continue;
      if (claimed.has(element.parentElement)) { claimed.add(element); continue; }
      if (!element.firstChild) continue;
      if (element.hasAttribute('data-vlr-seg')) {
        if (!element.childElementCount || !element.querySelector(deniedPageArea)) found.push(element);
        continue;
      }
      if (isBlockish(element) || standaloneInline(element)) {
        if (!hasBlockChild(element)) {
          if (element.childElementCount && element.querySelector(deniedPageArea)) continue;
          // Keep separate controls apart in navigation and flex/grid rows.
          if (!directText(element) && element.children.length &&
              (element.matches('nav,header,footer') || /flex|grid/u.test(getComputedStyle(element).display))) continue;
          found.push(element); claimed.add(element); continue;
        }
        if (directText(element) && element.querySelector(':scope > br') && !element.querySelector(deniedPageArea)) {
          for (const segment of splitBreaks(element)) found.push(segment);
        }
      }
    }
    return found.filter(element => {
      if (element.querySelector('[data-vlr-block]') || !element.getClientRects().length) return false;
      const text = T.elementText(element);
      return T.isTranslatable(text) && automaticPageAllowed(element, text);
    });
  }
  function registerBlocks(elements) {
    // Mark the scan in one pass. Interleaving a CSS mutation and a
    // geometry read invalidates layout for every block on a long page.
    const fresh = new Set();
    for (const element of elements) {
      if (page.blocks.has(element) || fresh.has(element)) continue;
      fresh.add(element);
      element.setAttribute('data-vlr-block', '');
    }
    for (const element of fresh) {
      // Later insertions use the observer. Only the first scan snapshots the viewport.
      const rect = page.scanned ? null : element.getBoundingClientRect();
      const initial = rect !== null && rect.top < innerHeight && rect.bottom > 0;
      const entry = {state: 'waiting', source: '', initial};
      page.blocks.set(element, entry);
      // Snapshot the start of the requested reading range, before any
      // translation changes layout. Never backfill newly inserted content.
      if (rect && page.manual && top && rect.bottom > 0 && rect.right > 0 && rect.left < innerWidth) {
        entry.gap = {element, y: scrollY + rect.bottom};
        page.gaps.push(entry.gap);
      }
      page.observer.observe(element);
    }
    throttledPill();
  }
  function scanPage() {
    if (!page.active) return;
    const novel = document.querySelectorAll(NOVEL_BODIES.join(','));
    for (const body of novel) registerBlocks(collectBlocks(body));
    registerBlocks(collectBlocks(document.body));
    if (!page.scanned) { page.scanned = true; throttledPill(); }
  }
  const blockSource = element => {
    // Keep the live privacy and source checks on every preview. With just
    // one source text node (and possibly our output) no BR can contribute
    // a structural newline. Only literal line breaks need a style read.
    const first = element.firstChild, tail = first?.nextSibling;
    if (first?.nodeType === 3 && (!tail || (tail === element.lastChild &&
        tail.nodeType === 1 && tail.hasAttribute('data-vlr')))) {
      const text = T.elementText(element, true);
      if (!/[\r\n]/u.test(text) || /^(?:pre|break)/u.test(getComputedStyle(element).whiteSpace)) return text;
      // elementText already normalized tabs and non-breaking spaces.
      return text.replace(/[ \r\n]+/gu, ' ');
    }
    return T.elementText(element, /^(?:pre|break)/u.test(getComputedStyle(element).whiteSpace));
  };
  function renderBlock(element, text) {
    const entry = page.blocks.get(element);
    let output = entry.output;
    // A site may keep the span and reuse it for its own content.
    if (output?.parentNode === element && (!output.hasAttribute('data-vlr') ||
        output.textContent !== entry.outputText || entry.outputChanged?.())) return;
    // A site can keep the same words inside a link or add a control with no text.
    function rememberText(target) {
      const leaf = target.firstChild;
      entry.outputChanged = () => target.firstChild !== leaf || target.lastChild !== leaf ||
        (target !== output && (output.firstChild !== target || output.lastChild !== target));
    }
    entry.outputText = text;
    if (!output || output.parentNode !== element) {
      output = entry.output = document.createElement('span');
      output.className = 'vlr-tr';
      output.setAttribute('data-vlr', '');
      // Resolve against the source block on every reflow, including changes
      // to a site's own reading-size control after the translation appeared.
      output.style.setProperty('--vlr-size', '1em');
      const style = getComputedStyle(element);
      if (style.webkitLineClamp !== 'none' || /hidden|clip/u.test(style.overflowY) || style.textOverflow === 'ellipsis') {
        element.setAttribute('data-vlr-expand', '');
      }
      if (/flex/u.test(style.display) && style.flexDirection.startsWith('row')) element.setAttribute('data-vlr-wrap', '');
      element.append(output);
    }
    // Only style our own translation, never wrap the original or replace a link.
    // A short heading may fit even with a longer Latin source. Keep the
    // phrase intact and allow the normal separator to wrap on narrow pages.
    const sourceLength = text.length <= 30 ? entry.source.length : Infinity;
    const short = sourceLength <= 32 || sourceLength <= 80 && element.matches('article > h1,article > section > h1') &&
      element.firstChild?.nodeType === 3 && element.childNodes.length === 2 && output === element.lastChild;
    const label = output.toggleAttribute('data-vlr-label', short && !element.hasAttribute('data-vlr-wrap') &&
      (element.matches('header a,nav a,aside p,h1,h2,h3,th,td,[role="heading"],[role="log"] > div') ||
        // Only isolated captions, cards and comments can share a line.
        // The existing inline-block wraps naturally at the separator.
        element.matches('figcaption,article > p:only-child,.card > p:only-of-type,.cards article > p:only-of-type,[itemprop="comment"] > p:only-child,[role="feed"] article > p:only-of-type') &&
        !element.querySelector(':scope > :not([data-vlr])')) &&
      !element.querySelector('br,input,button,[contenteditable],a,[role="button"]'));
    const lang = settings.target === 'zh' ? 'zh-Hant' : settings.target;
    if (output.lang !== lang) output.lang = lang;
    let target = output;
    if (label) {
      const phrase = output.firstChild;
      if (phrase?.tagName !== 'SPAN' || phrase !== output.lastChild ||
          phrase.attributes.length !== 1 || phrase.getAttribute('data-vlr-phrase') !== '') {
        const fresh = document.createElement('span');
        fresh.setAttribute('data-vlr-phrase', '');
        fresh.textContent = text;
        output.replaceChildren(fresh);
        rememberText(fresh);
        return;
      }
      target = phrase;
    }
    // Preserve the text node while streaming. A label change can rebuild it.
    const child = target.firstChild;
    if (child?.nodeType === 3 && child === target.lastChild && text) {
      if (child.data !== text) child.data = text;
    } else {
      target.textContent = text;
      rememberText(target);
    }
  }
  async function recoverVisibleLead() {
    const lead = page.coldLead;
    if (!lead?.laterFinal || lead.entry.state !== 'failed' || !lead.timedOut) return;
    // Consume before dispatch. A later final, mutation, or a second timeout
    // must not enqueue yet another request for this page.
    page.coldLead = null;
    const {element, entry, run, generation} = lead;
    // A hidden page and a background tab are different checks. A windowless
    // browser may report a background document as visible. Check with no text.
    if (document.visibilityState !== 'visible' || !extensionOn) return;
    try {
      const current = await chrome.runtime.sendMessage({type: 'reader-recovery-active'});
      if (!current?.ok) return;
    } catch { return; }
    if (epoch !== generation || !page.active || !extensionOn || !settings.desktop || settings.target !== 'zh' ||
        page.mode !== 'bilingual' || page.run !== run || location.href !== page.route ||
        page.blocks.get(element) !== entry || entry.state !== 'failed' || entry.run !== run || settings.glossary.length ||
        entry.source !== lead.source || entry.source !== blockSource(element) ||
        !automaticPageAllowed(element, entry.source) || !page.failed) return;
    const direction = T.directionFor(entry.source, settings.target, element.closest('[lang]')?.lang || pageLang());
    if (!['ja-zh','en-zh'].includes(direction) || !T.eligibleLead(element, page.blocks, run, direction) ||
        T.readerParts(entry.source, direction === 'ja-zh' ? 230 : 420).length !== 1) return;
    page.failed--;
    if (!page.failed) page.error = '';
    entry.state = 'waiting';
    void translateBlock(element, true);
  }
  async function translateBlock(element, recovering = false, portHandoff = false) {
    if (!page.active) return;
    if (page.route !== location.href) advancePageRoute();
    const entry = page.blocks.get(element);
    if (!entry || entry.state === 'busy' || entry.state === 'failed') return;
    if (entry.swaps?.length && entry.swaps.every(swapAlive)) return;
    const copy = entry.copy;
    if (copy) {
      if (copy.epoch !== epoch || !extensionOn || contextLost || page.mode !== 'bilingual' || !element.isConnected) return;
      if (document.visibilityState !== 'visible') return parkCopy(element);
      // Retire each stale intersection separately, even within the same observer delivery.
      if (entry.run !== page.run) return detachBlock(element, entry, true);
    }
    if (entry.fill && entry.state === 'waiting' && (!canFill() || !gapAllowed(element))) {
      entry.fill = false;
      return;
    }
    const source = blockSource(element);
    if (copy) {
      if (source !== entry.source) {
        // Style and privacy attributes can change without a text mutation.
        const fresh = !!source && T.isTranslatable(source) && automaticPageAllowed(element, source) &&
          !(element.childElementCount && hasBlockChild(element));
        return detachBlock(element, entry, fresh);
      }
      entry.copy = null;
      portHandoff = copy.portHandoff;
    }
    if (entry.state === 'done' && entry.source === source) return;
    if (!automaticPageAllowed(element, source)) {
      detachBlock(element, entry);
      return;
    }
    const run = page.run;
    let promotion;
    const moved = () => page.run !== run || location.href !== page.route;
    const staleFill = () => entry.fill && (!canFill() || entry.run !== page.run || !gapAllowed(element));
    entry.state = 'busy'; entry.source = source; entry.run = page.run; page.pending++;
    throttledPill();
    try {
      // Another block can own the request. Only revoke this consumer's writes.
      // For plain text, avoid one observer per row and a layout read on every preview.
      // Only the ancestry of this pending request lives until the reply.
      const styles = [];
      for (let n = element; n; n = n.parentElement) {
        styles.push(n, n.id, n.getAttribute?.('class'), n.getAttribute?.('style'));
      }
      const unchanged = () => {
        let i = 0;
        for (let n = element; n; n = n.parentElement) {
          if (n !== styles[i++] || n.id !== styles[i++] || n.getAttribute?.('class') !== styles[i++] ||
              n.getAttribute?.('style') !== styles[i++]) return false;
        }
        return i === styles.length;
      };
      const mayWrite = () => {
        if (automaticPageAllowed(element, source, unchanged())) return true;
        detachBlock(element, entry);
        throttledPill();
        queueGaps();
        return false;
      };
      if (page.mode === 'replace') {
        const cancelled = () => page.blocks.get(element) !== entry || page.mode !== 'replace' || moved() || staleFill() || !mayWrite();
        // Register each write synchronously. Restore/mode changes can happen
        // while another BR group in the same paragraph is still in flight.
        const applied = entry.swaps = [];
        const swaps = await Promise.allSettled(textGroups(element).map(slots => swapGroup(slots, {cancelled, owner: element, applied})));
        const failed = swaps.find(result => result.status === 'rejected');
        if (cancelled() || failed) {
          applied.splice(0).forEach(restoreSwap);
          if (staleFill()) throw new Error('cancelled');
          if (failed) throw failed.reason;
          return;
        }
        if (entry.changed && (!applied.length || !applied.every(swapAlive))) {
          detachBlock(element, entry);
          scanPage();
          return;
        }
        entry.rendered = blockSource(element);
      } else {
        const owned = () => page.blocks.get(element) === entry && entry.state === 'busy' &&
          page.mode !== 'replace' && !moved() && mayWrite();
        const current = () => element.isConnected && !staleFill() && blockSource(element) === source;
        const translated = await translate(source, {owner: element, copy, portHandoff, local: recovering === true ? 'recover-lead' : false, lang: element.closest('[lang]')?.lang || pageLang(), onPreview: value => {
          if (owned() && current()) renderBlock(element, value + '…');
        }});
        if (!owned()) return;
        if (!current()) {
          if (entry.fill) throw new Error('cancelled');
          discardOutput(element, entry);
          entry.state = 'waiting';
          // Retire this attempt before rechecking a changed source that may now be private.
          if (element.isConnected) promotion = {portHandoff:false};
          return;
        }
        if (translated && translated !== source) renderBlock(element, translated);
        else { discardOutput(element, entry); entry.skipped = true; page.skipped++; }
      }
      entry.state = 'done'; page.done++;
      if (!entry.fill && page.mode !== 'replace' && looks.has(entry.key)) unread.add(element);
      if (page.coldLead?.entry === entry) page.coldLead = null;
      else if (page.coldLead && page.coldLead.run === entry.run && element.matches('p') &&
          element.querySelector(':scope > .vlr-tr[data-vlr]')) {
        page.coldLead.laterFinal = true;
        recoverVisibleLead();
      }
      if (!page.lead && element.matches('p')) {
        // pump() in the promise finalizer runs before the first paragraph is painted.
        // Recheck eligibility immediately after that first final paint.
        page.lead = true;
        pump();
      }
    } catch (error) {
      if (moved()) return;
      if (error?.staleBlock === entry && page.blocks.get(element) === entry) {
        detachBlock(element, entry, true);
        throttledPill();
        return;
      }
      // A recycled card can be the same element with a new registration.
      const nextCopy = error?.parkCopy || error?.copy;
      // A temporarily hidden card may wait for re-entry, never dispatch from here.
      const hiddenCopy = nextCopy && (document.visibilityState !== 'visible' ||
        (element.isConnected && element.checkVisibility?.({opacityProperty:true, visibilityProperty:true}) === false &&
          !deniedPageRoot(element) && !element.querySelector(deniedPageArea) && blockSource(element) === source));
      if ((error?.parkCopy || (error?.lostOwner && error.lostOwner !== entry)) &&
          page.blocks.get(element) === entry && page.active && extensionOn && !contextLost &&
          !recovering && !entry.fill && element.isConnected &&
          (page.mode === 'bilingual' ? nextCopy?.epoch === epoch : page.mode === 'replace' && !entry.retriedOwner) &&
          (hiddenCopy || (blockSource(element) === source && automaticPageAllowed(element, source)))) {
        if (page.mode === 'replace') entry.retriedOwner = true;
        else {
          entry.copy = nextCopy;
          // Park outside the manual gap queue. Keep visible first-screen copies immediate.
          entry.state = 'parked';
          if (hiddenCopy || error.parkCopy) return parkCopy(element);
          const rect = element.getBoundingClientRect();
          if (rect && (rect.bottom <= 0 || rect.top >= innerHeight ||
              rect.right <= 0 || rect.left >= innerWidth)) return parkCopy(element);
        }
        entry.state = 'waiting';
        promotion = error;
        return;
      }
      if (page.blocks.get(element) === entry && entry.fill && error?.message === 'cancelled') {
        // A worker can decline local backfill during live capture. Its ticket
        // is already spent and the reader may never scroll back to the block.
        const orphan = error.lostFillOwner && error.lostFillOwner !== entry;
        const eligible = (error.fillRejected === true || orphan) && !staleFill() && blockSource(element) === source;
        const bottom = eligible ? element.getBoundingClientRect().bottom : Infinity;
        const held = bottom <= 0;
        // A return above the row waits for a new crossing, even when the
        // shared owner vanished. Only an in-place retry spends that allowance.
        if (eligible && entry.gap?.element === element &&
            (!held || (orphan && !entry.gap.retriedOrphan))) {
          entry.gap.requeued = true;
          entry.gap.y = scrollY + bottom;
          insertGap(entry.gap);
          // A new ticket below the viewport can outlive an earlier end sweep.
          if (page.endCursor != null && bottom > innerHeight) page.tailGrew = true;
          if (held) {
            entry.gap.retriedOrphan = true;
            entry.state = 'waiting';
            entry.fill = false;
            return;
          }
        }
        entry.state = held ? 'failed' : 'waiting';
        entry.fill = entry.retryOnSight = held;
        if (held) {
          page.failed++;
          page.error = t('部分文字未能翻譯，已保留原文。');
        }
        if (page.active && location.href === page.route && extensionOn) {
          // A crossed block can be well above the observer margin when
          // visibility returns. Keep its original ticket once, without
          // reading the hidden document or starting a separate timer.
          const gap = entry.gap;
          if (document.visibilityState === 'hidden' && page.manual && entry.run === page.run &&
              page.generation === epoch && gap && !gap.resumed && page.sortedGaps) {
            gap.resumed = true;
            insertGap(gap);
          }
          page.observer.unobserve(element); page.observer.observe(element);
        }
      } else if (page.blocks.get(element) === entry) {
        discardOutput(element, entry);
        entry.state = 'failed'; page.failed++; page.error = String(error?.message || error || '');
        if (page.coldLead?.entry === entry) {
          if (/^translate timed out$/iu.test(page.error)) {
            page.coldLead.timedOut = true;
            recoverVisibleLead();
          } else page.coldLead = null;
        }
      }
    } finally {
      if (page.blocks.get(element) === entry) {
        page.pending--;
        if (promotion) void translateBlock(element, false, promotion.portHandoff);
        else if (moved()) {
          // Discard this run's preview and ask the observer for fresh visibility.
          discardOutput(element, entry);
          entry.state = 'waiting'; entry.fill = false;
          if (page.active && element.isConnected) {
            page.observer.unobserve(element); page.observer.observe(element);
          }
        }
        throttledPill(); queueGaps();
      }
      pumpReviews();
    }
  }

  // An intersection while hidden need not fire again on return. Reuse the
  // reader's observer and ordering, never a timer or the manual fill channel.
  function parkCopy(element) {
    page.observer.unobserve(element);
    if (document.visibilityState === 'visible') return page.observer.observe(element);
    (page.hiddenCopies ??= new Set()).add(element);
    document.addEventListener('visibilitychange', resumeCopies);
  }
  function resumeCopies() {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', resumeCopies);
    for (const element of page.hiddenCopies) page.observer.observe(element);
    page.hiddenCopies.clear();
  }

  // A same-document navigation can reuse both a node and its words while
  // changing their meaning. Only the numeric generation leaves this page.
  function advancePageRoute() {
    page.manual = false;
    resetGaps();
    page.route = location.href;
    page.earlyLabels = 0; page.entryY = scrollY;
    page.run = (page.run || 0) + 1;
    page.lead = false;
    page.coldLead = null; page.opening = null;
    memo.clear(); looks.clear(); unread.clear();
    // Busy decoder lanes can take a full timeout to drain. Never accumulate
    // unsent jobs for previous routes behind them. Urgent work has its own queue.
    for (const job of queue.splice(0)) job.reject(new Error('cancelled'));
    // Check each group once, before any undo can invalidate layout.
    const intact = new Map(), retire = [];
    for (const [el, entry] of page.blocks) {
      const group = entry.lineGroup;
      if (group && !intact.has(group)) intact.set(group, currentLineGroup(group));
      if (entry.state === 'busy' || (entry.state === 'done' && entry.contextual) ||
          (group && !intact.get(group))) retire.push([el, entry]);
    }
    for (const [el, entry] of retire) detachBlock(el, entry, true);
    throttledPill();
  }

  // Keep a finished group across an anchor jump only while its entire input
  // still belongs together. The group holds neither text nor strong DOM references.
  function currentLineGroup(group) {
    let previous;
    const parent = group.parent.deref();
    return parent && group.rows.every(row => {
      const el = row.deref(), entry = page.blocks.get(el);
      if (!el || el.parentElement !== parent || entry?.lineGroup !== group || entry.state !== 'done' ||
          entry.contextual || (previous && !adjacentLines(previous, el)) ||
          !automaticPageAllowed(el, entry.source) || blockSource(el) !== entry.source ||
          T.directionFor(entry.source, settings.target, el.closest('[lang]')?.lang || pageLang()) !== group.direction) return false;
      previous = el;
      return true;
    });
  }
  // ---------- a second look at finished paragraphs ----------
  // What is on the page is already complete. Once no text is waiting, the App reads the paragraphs in
  // and near the view again with the same model, and sends a new text where one is clearly better.
  const REVIEWS = 6;
  const looks = new Map(), unread = new Set();
  let reviewing = 0, reviewScheduled = false;
  function rememberLook(key, look) {
    looks.set(key, look);
    if (looks.size > 600) looks.delete(looks.keys().next().value);
  }
  function pumpReviews() {
    if (!unread.size || running || page.pending || selectionBusy() || reviewing >= REVIEWS || !settings.review || !parallel() || !extensionOn || contextLost ||
        !page.active || page.route !== location.href || page.mode !== 'bilingual' || document.visibilityState !== 'visible') return;
    const near = [], cutoff = 11;
    for (const element of [...unread]) {
      const rank = readingRank(element, false, cutoff);
      if (rank < cutoff || rank === Infinity) near.push([element, rank]);
    }
    for (const [element, rank] of near.sort((a, b) => a[1] - b[1])) {
      if (reviewing >= REVIEWS) return;
      unread.delete(element);
      const entry = page.blocks.get(element), look = entry?.state === 'done' ? looks.get(entry.key) : undefined;
      if (!look || look.asked || !memo.has(entry.key) || !reviewCurrent(element, entry, look, rank)) continue;
      const output = element.querySelector(':scope > .vlr-tr[data-vlr]');
      if (!output || selectedBlock(element)) continue;
      look.asked = true;
      void review(element, entry, look, output, near);
    }
  }
  function selectedBlock(element) {
    const selection = getSelection();
    return selection && !selection.isCollapsed && selection.containsNode(element, true);
  }
  // Only the synchronous pass over near can reuse its ranks. After either await,
  // read live geometry again: a preceding copy may already have changed the layout.
  function reviewCurrent(element, entry, look, rank) {
    return extensionOn && !contextLost && settings.review && parallel() && !settings.glossary.length &&
      page.active && page.mode === 'bilingual' && page.route === location.href && document.visibilityState === 'visible' &&
      page.run === look.run && entry.run === look.run && page.blocks.get(element) === entry &&
      entry.state === 'done' && !entry.fill && looks.get(entry.key) === look &&
      element.isConnected && !element.closest(CHATTER) && automaticPageAllowed(element, entry.source) &&
      blockSource(element) === entry.source && (rank ?? readingRank(element)) < 11 &&
      T.directionFor(entry.source, settings.target, element.closest('[lang]')?.lang || pageLang()) === look.direction &&
      look.parts.every(part => !part.heading || T.articleHeading(element, page.blocks, look.direction, look.run) === part.heading);
  }
  async function review(element, entry, look, output, near) {
    const {key, source} = entry, task = memo.get(key), original = output.textContent;
    // One answer for equal visible blocks. Capture each output before waiting,
    // then recheck its own source, permissions, context and selection twice.
    const targets = [[element, entry, output]];
    for (const [other, rank] of near) {
      if (other === element || !unread.has(other)) continue;
      const sibling = page.blocks.get(other);
      if (sibling?.key !== key || sibling.source !== source || !reviewCurrent(other, sibling, look, rank) || selectedBlock(other)) continue;
      const node = other.querySelector(':scope > .vlr-tr[data-vlr]');
      if (node && node.textContent === original) targets.push([other, sibling, node]);
    }
    const current = (owner, block, node) => block.key === key && block.source === source &&
      memo.get(key) === task && reviewCurrent(owner, block, look) &&
      owner.querySelector(':scope > .vlr-tr[data-vlr]') === node && node.textContent === original &&
      !selectedBlock(owner);
    reviewing++;
    try {
      const values = await Promise.all(look.parts.map(async ({text, heading}) => String((await chrome.runtime.sendMessage({
        type: 'reader-review', text, direction: look.direction, pageRun: look.run, ...(heading && {pageHeading: heading})}))?.text || '')));
      // The initial pass already joined and formatted these exact parts.
      if (!values.some((value, i) => value && value !== look.parts[i].value)) return;
      const value = look.joined(look.parts.map((part, index) => values[index] || part.value));
      if (!value || value === source) return;
      for (const [owner, block, node] of targets) {
        if (!current(owner, block, node)) continue;
        const translated = await translate(source, {owner, lang: owner.closest('[lang]')?.lang || pageLang(),
          reviewed: {key, task, value}});
        if (translated && translated !== original && translated !== source && current(owner, block, node)) renderBlock(owner, translated);
      }
    } catch (error) { if (/context invalidated/iu.test(error?.message || '')) contextLost = true; }
    finally {
      reviewing--;
      // Several replies can settle together. Share one fresh layout pass,
      // without keeping a node or a rank across a scroll or page change.
      if (unread.size && !reviewScheduled) {
        reviewScheduled = true;
        void Promise.resolve().then(() => {
          reviewScheduled = false;
          pumpReviews();
        });
      }
    }
  }
  function updatePagePill() {
    if (!top || !page.active || page.dismissed) return;
    const status = T.pageStatus({total: page.blocks.size, done: page.done, pending: page.pending, failed: page.failed, skipped: page.skipped,
      scanned: page.scanned, startedAt: page.startedAt, error: page.error}, Date.now());
    showPill('page', () => {
      const parts = [message(t(status.key, status.values))];
      if (page.error.includes('TRANSLATION_DISABLED')) parts.push(message(t('請在 VocaLume 桌面 App 開啟翻譯。')));
      if (page.failed) parts.push(button(t('{failed} 段失敗，點此重試', {failed: page.failed}), retryFailed));
      parts.push(button(page.mode === 'replace' ? t('雙語對照') : t('只看譯文'), () => setPageMode(page.mode === 'replace' ? 'bilingual' : 'replace')));
      const auto = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox'; box.checked = settings.autoSites[host] === true;
      box.addEventListener('change', () => saveAutoSite(box.checked));
      auto.append(box, t('此網站自動翻譯'));
      parts.push(auto, button(t('還原原文'), () => stopPage(true)));
      return parts;
    });
  }
  // The pill re-renders on every progress tick; throttle it so long pages stay smooth.
  const renderPill = updatePagePill;
  let pillFrame = 0;
  function throttledPill() { if (!pillFrame) pillFrame = requestAnimationFrame(() => { pillFrame = 0; renderPill(); }); }
  function retryFailed() {
    page.coldLead = null;
    for (const [element, entry] of page.blocks) {
      if (entry.state !== 'failed') continue;
      // A failed local fill must remain retryable while its route is unavailable.
      if (entry.fill && (!canFill() || !gapAllowed(element) ||
          (entry.source && blockSource(element) !== entry.source))) continue;
      page.failed--;
      entry.state = 'waiting';
      entry.reattached = false;
      entry.retryOnSight = false;
      void translateBlock(element);
    }
    if (!page.failed) page.error = '';
    throttledPill();
  }
  function setPageMode(mode) {
    const previous = page.mode;
    page.mode = mode === 'replace' ? 'replace' : 'bilingual';
    if (previous !== page.mode && page.blocks.size) {
      // Start again from the original text; finished translations come from the cache.
      // The synchronous full scan below also covers any queued site changes.
      // Do not enqueue another full scan for unwrapping our own BR spans.
      clearTimeout(page.scanTimer); page.scanTimer = 0;
      page.mutations?.disconnect();
      splitMoves = null;
      try { clearPage(); }
      finally { page.mutations?.observe(document.body, {childList:true, characterData:true, subtree:true}); }
      page.scanned = false; page.entryY = scrollY; page.lead = false; page.opening = null;
      page.run++;
      scanPage();
      if (settings.desktop && document.visibilityState === 'visible') startVisible();
    }
    chrome.storage.local.set({readerPageMode: page.mode}).catch(() => {});
    updatePagePill();
  }
  async function saveAutoSite(enabled) {
    const {readerAutoSites = {}} = await chrome.storage.local.get('readerAutoSites');
    const next = {...readerAutoSites};
    if (enabled) next[host] = true; else delete next[host];
    await chrome.storage.local.set({readerAutoSites: next});
  }
  /** The first paragraph on screen and the heading above it: what the reader looks at first. */
  function openingBlocks(visible) {
    const body = visible.find(([el, rank]) => rank < 2 && !el.matches('h1,h2,h3,h4,h5,h6,[role="heading"]') &&
      (rank < 1 || T.elementText(el).length >= 40))?.[0];
    let heading;
    for (const [el, rank] of visible) {
      if (rank < 2 && el.matches('h1,h2,[role="heading"]') &&
          (!body || el.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        heading = el;
        if (el.matches('h1')) break;
      }
    }
    return [body, heading].filter(Boolean);
  }
  // Start with what is on screen. The observer needs another frame to report the same blocks.
  function startVisible() {
    const visible = [];
    for (const [el, entry] of page.blocks) if (entry.initial && entry.state === 'waiting') visible.push([el, readingRank(el)]);
    const opening = openingBlocks(visible);
    page.opening = new Set(opening);
    if (!parallel()) return;
    queueReadingRange(new Set([...opening, ...visible.sort((a, b) => a[1] - b[1]).map(([el]) => el)]), false);
  }
  // One synchronous observer delivery can expose many copies of the same
  // card. Start jobs immediately, then rank their waiting copies in one pass.
  function queueReadingRange(elements, reorder) {
    const copies = page.copies = new Map();
    try { for (const el of elements) enterReadingRange(el); }
    finally { page.copies = null; }
    if (copies.size) for (const job of queue) {
      const owners = copies.get(job.group?.task);
      if (!owners) continue;
      for (const owner of owners) if (job.owner !== owner) {
        (job.shared ||= new Set()).add(owner);
        job.initial ||= page.blocks.get(owner)?.initial;
        reorder = true;
      }
    }
    if (reorder) reorderPending();
  }
  // IntersectionObserver can miss paragraphs entirely between two large scroll steps.
  // Only finish content the reader actually crossed. Keep automatic sites, external
  // providers, live chat, forms and background documents out of this extra work.
  let gapTimer = 0;
  // A generic site span does not qualify for manual local recovery.
  const splitSegments = new WeakSet();
  function resetGaps() {
    clearTimeout(gapTimer); gapTimer = 0;
    page.gaps = []; page.sortedGaps = false; page.endCursor = null;
    page.reorderAt = Infinity; page.tailGrew = false; page.repeatEnd = false;
  }
  function canFill() {
    return page.active && page.manual && !settings.autoSites[host] && top && extensionOn && !contextLost &&
      settings.desktop && lanes > 0 && page.route === location.href &&
      document.visibilityState === 'visible' && page.generation === epoch;
  }
  const gapExcluded = 'form,dialog,nav,footer,aside,[aria-live],[role="log"],[role="feed"],[role="dialog"],[role="navigation"],[contenteditable],[class*="chat" i],[class*="comment" i],[id*="chat" i],[id*="comment" i],[itemprop="comment"]';
  function gapBounds(el) {
    if (!el?.isConnected || (!el.matches('p,li,td,th,h1,h2,h3,h4,h5,h6,figcaption,div,[role="paragraph"]') &&
        !(splitSegments.has(el) && el.hasAttribute('data-vlr-seg'))) ||
        el.closest(gapExcluded) || el.querySelector(gapExcluded) || !el.closest('main,article,[role="main"],[role="article"]') ||
        !el.checkVisibility?.({opacityProperty:true,visibilityProperty:true})) return null;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < innerWidth &&
      automaticPageAllowed(el, blockSource(el)) ? rect : null;
  }
  function gapAllowed(el) {
    return !!gapBounds(el);
  }
  function queueGaps() {
    if (gapTimer || !canFill() || !page.gaps.length || scrollY <= page.entryY || page.pending > 3 ||
        (page.sortedGaps && page.reorderAt > scrollY && page.gaps.at(-1).y > scrollY &&
         (!page.atEnd || page.endCursor === 0))) return;
    gapTimer = setTimeout(fillGaps, 110);
  }
  function orderGaps() {
    page.gaps.sort((a,b) => b.y - a.y);
    page.sortedGaps = true;
    page.reorderAt = Infinity;
  }
  function insertGap(gap) {
    if (page.reorderAt < Infinity) orderGaps();
    let lo = 0, hi = page.gaps.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (page.gaps[mid].y > gap.y) lo = mid + 1; else hi = mid;
    }
    page.gaps.splice(lo, 0, gap);
  }
  function fillGaps() {
    gapTimer = 0;
    if (!canFill() || page.pending > 3 || scrollY <= page.entryY) return;
    if (urgent.length || selectionBusy()) { queueGaps(); return; }
    // A jump can land in whitespace without a single observer entry.
    // Reorder a changed suffix only when a lowered ticket can be crossed.
    if (!page.sortedGaps || page.reorderAt <= scrollY) orderGaps();
    let count = 0, budget = 4 - page.pending;
    while (page.gaps.length && count++ < 80 && budget > 0) {
      let index = page.gaps.length - 1;
      if (page.gaps[index].y > scrollY) {
        // A collapsing banner can leave cached coordinates past the new
        // document end. Check the remaining tickets once per end sweep, under
        // the same budget. Leave untouched rows available for later scrolls.
        if (!page.atEnd || page.endCursor === 0) break;
        index = Math.min(page.endCursor ?? page.gaps.length, page.gaps.length) - 1;
        page.endCursor = index;
        const ticket = page.gaps[index], node = ticket.element;
        const candidate = page.blocks.get(node);
        if (!candidate || candidate.gap !== ticket || candidate.state !== 'waiting' || !node?.isConnected) continue;
        const bottom = node.getBoundingClientRect().bottom;
        if (bottom > 0) {
          // The tail can grow again before this sweep starts. Keep a row
          // below us reachable on the next jump even after the cursor ends.
          if (bottom > innerHeight && !page.tailGrew &&
              scrollY + innerHeight < document.documentElement.scrollHeight - 3) page.tailGrew = true;
          // Lower keys stay in the checked suffix. Avoid shifting that
          // entire suffix on every row when a list reverses.
          const y = scrollY + bottom;
          if (y < ticket.y) {
            ticket.y = y;
            if (page.gaps[index + 1]?.y > y) page.reorderAt = Math.min(page.reorderAt, y);
          }
          continue;
        }
      }
      const gap = page.gaps[index], last = page.gaps.pop();
      if (last !== gap) {
        page.gaps[index] = last;
        page.reorderAt = Math.min(page.reorderAt, last.y);
      }
      const el = gap.element;
      const entry = page.blocks.get(el);
      if (!entry || entry.gap !== gap || entry.state !== 'waiting') continue;
      const bounds = gapBounds(el);
      if (!bounds) continue;
      if ((gap.resumed || gap.requeued) && blockSource(el) !== entry.source) continue;
      const bottom = bounds.bottom;
      if (bottom > 0) {
        // Earlier translations pushed this paragraph down. Revisit it
        // when the reader actually crosses its updated position.
        gap.y = scrollY + bottom;
        insertGap(gap);
        continue;
      }
      // A restored ticket must remain reachable after the end cursor ran out.
      if (gap.y > scrollY) gap.y = scrollY + bottom;
      entry.fill = true;
      budget--;
      void translateBlock(el);
    }
    // Finish the unread prefix before revisiting rows displaced by a reflow.
    if (page.endCursor === 0 && page.repeatEnd) {
      page.endCursor = null;
      page.repeatEnd = false;
    }
    queueGaps();
  }
  let pageIntent = 0;
  function enterReadingRange(el) {
    // Preserve the ordinary observer path if the reader returns before
    // clicking retry. Only the explicit retry above uses the local fill route.
    const entry = page.blocks.get(el);
    if (entry?.retryOnSight && entry.state === 'failed') {
      entry.retryOnSight = false;
      entry.fill = false;
      entry.state = 'waiting';
      page.failed--;
      if (!page.failed) page.error = '';
    }
    void translateBlock(el);
  }
  async function startPage(mode, manual = false) {
    const intent = pageIntent, route = location.href, generation = epoch;
    await ready;
    await askLanes();
    if (!extensionOn || intent !== pageIntent || route !== location.href || generation !== epoch) return;
    if (page.active) { if (mode) setPageMode(mode); return; }
    // A stopped reader did not observe the SPA navigation. Retire its
    // promises before assigning the new route, just as translateBlock does.
    if (page.route && page.route !== route) memo.clear();
    restoreSelections();
    resetGaps();
    page.manual = manual && !settings.autoSites[host]; page.generation = epoch;
    page.earlyLabels = 0; page.entryY = scrollY;
    page.run = (page.run || 0) + 1; page.route = location.href; page.lead = false; page.coldLead = null; page.opening = null;
    page.active = true; page.done = 0; page.failed = 0; page.pending = 0; page.skipped = 0; page.error = '';
    page.atEnd = false; page.dismissed = false; burst = 0; jumped = false; lastScrollTop = scrollY; page.scanned = false; page.startedAt = Date.now();
    // Redraw once the engine has had time to answer, so a slow start says so.
    clearTimeout(page.slowTimer);
    page.slowTimer = setTimeout(throttledPill, T.SLOW_ENGINE_MS + 100);
    setPageMode(mode || settings.pageMode);
    document.documentElement.classList.add('vlr-on');
    page.observer = new IntersectionObserver((entries, observer) => {
      if (!page.active || observer !== page.observer) return;

      const visible = entries.filter(e => e.isIntersecting).map(e => e.target);
      const ranks = new Map(visible.map(el => [el, readingRank(el)]));
      queueReadingRange(visible.sort((a,b) => ranks.get(a)-ranks.get(b)), true);
      queueGaps();
    }, {rootMargin: '800px 0px 1200px 0px'});
    // Only this frame can backfill crossed rows. Returning copies use their own listener.
    if (top && page.manual) document.addEventListener('visibilitychange', queueGaps);
    page.mutations = new MutationObserver(updateBlocks);
    page.mutations.observe(document.body, {childList: true, characterData: true, subtree: true});
    addEventListener('scroll', onPageScroll, {capture: true, passive: true});
    scanPage();
    if (settings.desktop && document.visibilityState === 'visible') startVisible();
    // Avoid waiting for IntersectionObserver's initial frame for the
    // first visible plain paragraph. The observer still owns all other
    // nodes and reuses translateBlock's pending and completion guards.
    if (settings.desktop && page.mode === 'bilingual' && extensionOn && document.visibilityState === 'visible') {
      for (const [el, entry] of page.blocks) {
        if (!entry.initial || !el.isConnected || !el.matches('p') || readingRank(el) !== 0) continue;
        if (el.closest('aside,nav,footer,form,blockquote,[role],[hidden],[inert],[aria-live],[aria-hidden="true"],[contenteditable]') ||
            !el.checkVisibility?.({opacityProperty:true,visibilityProperty:true})) break;
        const area = el.getBoundingClientRect();
        const x = (Math.max(0,area.left) + Math.min(innerWidth,area.right))/2;
        const y = (Math.max(0,area.top) + Math.min(innerHeight,area.bottom))/2;
        if (area.width && area.height && x >= 0 && x < innerWidth && y >= 0 && y < innerHeight &&
            el.contains(document.elementFromPoint(x,y))) {
          if (!page.coldLead && !page.lead && entry.state !== 'failed' && !settings.glossary.length &&
              el.matches('article > p, article > section > p')) {
            page.coldLead = {element: el, entry, source: blockSource(el), run: page.run, generation: epoch};
          }
          if (!parallel() && page.coldLead?.source.length >= 150 && openingPair(el)) void translateBlock(el.previousElementSibling);
          void translateBlock(el);
        }
        break;
      }
    }
  }
  function readingRank(element, atEnd = false, cutoff = Infinity) {
    if (!element?.isConnected) return Infinity;
    const r = element.getBoundingClientRect();
    const distance = Math.max(0, -r.bottom, r.top - innerHeight);
    const base = distance ? 10 + distance / innerHeight : 0;
    // Offscreen role adjustments can only increase the rank. Recheck geometry on every pass.
    if (base >= cutoff) return base;
    const peripheral = element.closest('nav,aside,footer,[role="navigation"]') || element.closest('body > header') && !element.matches('h1,h2');
    const prose = element.matches('p,blockquote,[role="paragraph"]') && !peripheral;
    const rank = base + (peripheral ? 3 : prose ? 0 : 1);
    // A jump to the end exposes many items at once. Prefer the newly exposed edge.
    return atEnd && rank < 10 ? rank - r.bottom / innerHeight : rank;
  }
  function reorderPending() {
    const ranks = new Map();
    let sharedRanks;
    const atEnd = scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 3;
    if (Math.abs(scrollY - lastScrollTop) > innerHeight) jumped = true;
    // Tail translations can grow the document before pending jobs drain.
    // Keep the end sweep at this scroll position, but rank with live bounds.
    if (atEnd || scrollY !== lastScrollTop) page.atEnd = atEnd;
    // A later jump may reach the end below the stale ticket keys.
    // Only rearm if the prior sweep actually found rows beyond the viewport.
    if (atEnd && page.tailGrew) {
      if (page.endCursor > 0) page.repeatEnd = true;
      else page.endCursor = null;
      page.tailGrew = false;
    }
    lastScrollTop = scrollY;
    for (const job of queue) {
      const {owner} = job;
      if (!ranks.has(owner)) ranks.set(owner, readingRank(owner, atEnd));
      let rank = ranks.get(owner);
      if (job.shared) for (const other of job.shared) {
        const block = page.blocks.get(other);
        if (!other.isConnected || block?.state !== 'busy' ||
            (page.mode === 'bilingual' && block.key !== job.key)) {
          job.shared.delete(other);
          continue;
        }
        sharedRanks ||= new Map();
        if (!sharedRanks.has(other)) sharedRanks.set(other, readingRank(other));
        rank = Math.min(rank, sharedRanks.get(other));
      }
      job.visible = rank < 10;
      if (!job.openingTitle && job.initial && job.visible && job.wide && single &&
          page.coldLead?.element?.previousElementSibling === owner && page.coldLead?.source.length < 150 &&
          openingPair(owner)) job.openingTitle = page.coldLead;
      // A translation near the top can push an unread paragraph below the
      // fold without any scroll. Keep its place until the reader moves on.
      const displaced = job.initial && rank >= 10 && Number.isFinite(rank) &&
        Math.abs(scrollY - page.entryY) < innerHeight * .2 &&
        owner.matches('article > p, article > section > p, main > p') &&
        !owner.closest('aside,nav,footer,[role="navigation"]');
      // Only a displaced *follower* can release a slot. The labels it
      // yields to must all still pass the live visibility check above.
      job.displaced = displaced;
      // With enough lanes the first screen is already being translated. Follow the reader.
      job.rank = parallel() ? (displaced ? 0 : rank) : job.initial && Number.isFinite(rank)
        ? -10 + (displaced ? 0 : rank < 10 ? rank : 4) : rank;
    }
    queue.sort((a,b) => a.rank - b.rank);
  }
  let scrollFrame = 0;
  function onPageScroll() {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (page.active) {
        if (page.manual && page.route !== location.href) {
          page.manual = false;
          resetGaps();
        }
        reorderPending(); queueGaps(); pumpReviews();
      }
    });
  }
  function detachBlock(element, entry, reobserve = false) {
    unread.delete(element);
    if (entry.gap) entry.gap.element = null;
    if (page.hiddenCopies?.delete(element) && !page.hiddenCopies.size)
      document.removeEventListener('visibilitychange', resumeCopies);
    if (entry.skipped) page.skipped--;
    if (page.coldLead?.entry === entry) page.coldLead = null;
    page.observer?.unobserve(element);
    if (entry.state === 'busy') page.pending--;
    if (entry.state === 'done') page.done--;
    if (entry.state === 'failed') page.failed--;
    if (reobserve && element.isConnected) {
      entry.superseded = true;
      // A new registration rejects late writes and goes through the usual
      // visibility, source and privacy checks without a full page scan.
      page.blocks.set(element, {state: 'waiting', source: ''});
      page.observer.observe(element);
    } else {
      page.blocks.delete(element);
      element.removeAttribute('data-vlr-block');
    }
    element.removeAttribute('data-vlr-expand');
    element.removeAttribute('data-vlr-wrap');
    entry.swaps?.splice(0).forEach(restoreSwap);
    discardOutput(element, entry);
  }
  function discardOutput(element, entry) {
    const output = entry.output;
    if (output?.parentNode === element && output.hasAttribute('data-vlr') &&
        output.textContent === entry.outputText && !entry.outputChanged?.()) output.remove();
    entry.output = null; entry.outputText = undefined; entry.outputChanged = undefined;
  }
  function updateBlocks(records) {
    if (!page.active) return;
    const moves = splitMoves;
    splitMoves = null;
    let scan = false;
    const dirty = new Set();
    for (const record of records) {
      if (moves && splitMutation(record, moves)) continue;
      const parent = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      // Direct output and its optional label already match the exclusion
      // below. Avoid an ancestor selector search per streaming text write.
      if (record.type === 'characterData' && parent &&
          (parent.hasAttribute('data-vlr') || parent.parentElement?.hasAttribute('data-vlr'))) continue;
      if (!parent || parent.closest('[data-vlr],vocalume-reader-ui,.jtl-social-translation,.jtl-social-controls')) continue;
      if (record.type === 'childList' && record.removedNodes.length) {
        const output = page.blocks.get(parent)?.output;
        if (output && [...record.removedNodes].includes(output)) dirty.add(parent);
      }
      // A social line is inserted beside a message: the target itself is
      // page content. A mixed record must still take the normal source path.
      if (record.type === 'childList' && [...record.addedNodes,...record.removedNodes].every(n =>
        n.nodeType === 1 && (n.hasAttribute('data-vlr') || n.matches('.jtl-social-translation,.jtl-social-controls')))) continue;
      const owner = parent.closest('[data-vlr-block]');
      if (owner) dirty.add(owner);
      // Only skip structurally excluded controls. A hidden or editable
      // region may become readable before the timer without another edit.
      // Still retire any registered descendants removed from a form.
      else if (!scan && !parent.closest('form,input,textarea,select')) scan = true;
      for (const node of record.removedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.isConnected) {
          if (page.blocks.get(node)?.lineGroup) dirty.add(node);
          continue;
        }
        if (page.blocks.has(node)) dirty.add(node);
        for (const el of node.querySelectorAll('[data-vlr-block]')) dirty.add(el);
      }
    }
    if (!scan && !dirty.size) return;
    if (page.route !== location.href) advancePageRoute();
    for (const el of dirty) {
      const entry = page.blocks.get(el);
      // A router can change history before replacing the neighbouring card.
      if (entry?.lineGroup && entry.run !== page.run && !currentLineGroup(entry.lineGroup)) {
        for (const row of entry.lineGroup.rows) {
          const member = row.deref(), block = page.blocks.get(member);
          if (block?.lineGroup !== entry.lineGroup) continue;
          // A recycled member may now own rows that need independent entries.
          const split = dirty.has(member) && member.isConnected && member.childElementCount && hasOnlyRows(member);
          detachBlock(member, block, !split);
          if (split) scan = true;
        }
        continue;
      }
      if (!entry) continue;
      if (entry.state === 'waiting') {
        if (entry.gap) entry.gap.element = null;
        if (!el.isConnected) detachBlock(el,entry);
        else if (el.childElementCount && hasBlockChild(el)) {
          // An offscreen placeholder became a list. Its old marker would
          // hide every row from the walker, even after a later rescan.
          detachBlock(el,entry);
          scan = true;
        }
        continue;
      }
      if (el.isConnected && blockSource(el) === (entry.rendered ?? entry.source) &&
          (!entry.swaps || entry.swaps.every(swapAlive)) &&
          !(page.mode === 'bilingual' && el.childElementCount && hasOnlyRows(el))) {
        // A redraw can drop just our finished line while keeping the source.
        // Reuse it once. A site that repeatedly removes it must not start a loop.
        if (entry.state === 'done' && entry.output && entry.output.parentNode !== el) {
          if (!entry.reattached && !entry.outputChanged?.() && !entry.output.parentNode && entry.output.hasAttribute('data-vlr') &&
              entry.output.textContent && entry.output.textContent === entry.outputText && page.route === location.href && automaticPageAllowed(el, entry.source)) {
            entry.reattached = true;
            el.append(entry.output);
          } else {
            entry.output = null; entry.outputText = undefined; entry.outputChanged = undefined;
            entry.state = 'failed';
            page.done--; page.failed++;
            throttledPill();
          }
        }
        continue;
      }
      if (entry.state === 'busy' && page.mode === 'replace' && el.isConnected) {
        // A write we own and an SPA edit can arrive in the same microtask.
        // Recheck once all slots have either been written or invalidated.
        entry.changed = true;
        continue;
      }
      detachBlock(el,entry);
      scan = true;
    }
    queueGaps();
    if (scan && !page.scanTimer) page.scanTimer = setTimeout(() => { page.scanTimer = 0; scanPage(); }, 75);
  }
  function clearPage() {
    resetGaps();
    for (const job of queue.splice(0)) {
      // setPageMode can synchronously rescan before the rejection handler.
      // Evict only this attempt, never a newer successful retry of the key.
      if (job.group?.task && memo.get(job.key) === job.group.task) memo.delete(job.key);
      job.reject(new Error('cancelled'));
    }
    for (const [element, entry] of page.blocks) detachBlock(element, entry);
    for (const span of document.querySelectorAll('[data-vlr-seg]')) {
      if (splitSegments.has(span)) span.replaceWith(...span.childNodes);
    }
    page.blocks.clear(); unread.clear(); looks.clear();
    page.coldLead = null;
    page.done = 0; page.failed = 0; page.pending = 0; page.skipped = 0; page.error = '';

  }
  function stopPage(user = false) {
    pageIntent++;
    restoreSelections();
    if (!page.active) return;
    page.active = false;
    document.removeEventListener('visibilitychange', queueGaps);
    removeEventListener('scroll', onPageScroll, true);
    page.observer?.disconnect(); page.mutations?.disconnect(); clearTimeout(page.scanTimer); page.scanTimer = 0; clearTimeout(page.slowTimer);
    splitMoves = null;
    clearPage();
    document.documentElement.classList.remove('vlr-on');
    removeSelectionUi(); closeBubble(); hidePill('page');
    if (user && settings.autoSites[host]) saveAutoSite(false);
  }

  // ---------- selection ----------
  let fab, bubble, selectionAnchor;
  const removeSelectionUi = () => { fab?.remove(); fab = null; };
  let bubbleResize;
  function closeBubble() {
    bubbleResize?.disconnect();
    bubbleResize = null;
    bubble?.remove();
    bubble = null;
  }
  // Adapted from Sakutto 1.15.2 src/dom/overlay.ts (place).
  // Copyright (c) 2026 jammaru. MIT, see vendor/SAKUTTO-LICENSE.txt.
  // Our article changes size while the card is open. Keep a live Range, not
  // a one-off client rectangle. Never write selection data into the page.
  function positionCard(card, anchor, initial) {
    if (card !== bubble || !card.isConnected) return;
    if (anchor && (!anchor.commonAncestorContainer.isConnected || anchor.collapsed)) {
      closeBubble();
      return;
    }
    const rect = anchor?.getBoundingClientRect() || initial || {left: innerWidth / 2 - 200, top: 80, bottom: 80};
    const width = innerWidth, height = innerHeight;
    if (anchor && (rect.bottom <= 0 || rect.top >= height || rect.right <= 0 || rect.left >= width)) {
      closeBubble();
      return;
    }
    const below = height - rect.bottom - 20, above = rect.top - 20;
    const available = Math.max(below, above);
    const limit = Math.max(0, Math.min(height - 24, Math.max(52, Math.min(height / 2, available))));
    if (card.style.maxHeight !== limit + 'px') card.style.maxHeight = limit + 'px';
    const {width: cardWidth, height: cardHeight} = card.getBoundingClientRect();
    let left = rect.left;
    if (left + cardWidth > width - 12) left = width - cardWidth - 12;
    let top = rect.bottom + 8;
    if (top + cardHeight > height - 12 && above >= below)
      top = Math.max(12, rect.top - cardHeight - 8);
    if (cardHeight > 0 && top + cardHeight > height - 12) top = height - cardHeight - 12;
    if (available < cardHeight) {
      if (rect.left >= cardWidth + 20) left = rect.left - cardWidth - 8;
      else if (width - rect.right >= cardWidth + 20) left = rect.right + 8;
    }
    card.style.left = Math.max(12, left) + 'px';
    card.style.top = Math.max(12, top) + 'px';
  }
  function selectionRect() {
    const selection = getSelection();
    if (!selection?.rangeCount) return null;
    return selection.getRangeAt(0).getBoundingClientRect();
  }
  function selectedText() {
    const selection = getSelection();
    const text = selection?.toString().trim() || '';
    if (!text || text.length > 5000) return '';
    const anchor = selection.anchorNode?.parentElement;
    if (anchor?.closest('input,textarea,[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"],vocalume-reader-ui')) return '';
    return text;
  }
  async function showTranslation(text, rect, anchor) {
    closeBubble();
    const {shadow} = uiRoot();
    bubble = document.createElement('div');
    bubble.className = 'bubble';
    const source = document.createElement('div');
    source.className = 'src'; source.textContent = text;
    const body = document.createElement('div');
    body.textContent = t('翻譯中…');
    const bar = document.createElement('div');
    bar.className = 'bar';
    const copy = button(t('複製譯文'), async () => {
      await navigator.clipboard.writeText(body.textContent).catch(() => {});
      copy.textContent = t('已複製');
    });
    const owner = bubble, selection = selectionGeneration, original = anchor?.toString();
    const current = () => {
      if (owner !== bubble || !owner.isConnected || selection !== selectionGeneration || !extensionOn) return false;
      if (selectionRoute !== location.href || (anchor && anchor.toString() !== original)) {
        closeBubble();
        return false;
      }
      return true;
    };
    copy.disabled = true;
    bar.append(copy, button(t('關閉'), closeBubble));
    bubble.append(source, body, bar);
    shadow.append(bubble);
    const place = () => positionCard(owner, anchor, rect);
    place();
    if (owner !== bubble) return;
    if (typeof ResizeObserver === 'function') {
      bubbleResize = new ResizeObserver(place);
      bubbleResize.observe(owner);
      bubbleResize.observe(document.documentElement);
      if (document.body) bubbleResize.observe(document.body);
      const parent = anchor?.startContainer.parentElement;
      if (parent) bubbleResize.observe(parent);
    }
    try {
      const translated = await translate(text, {priority: true, local: true, onPreview: value => {
        if (current()) body.textContent = value + '…';
      }});
      if (!current()) return;
      copy.disabled = !translated;
      body.textContent = translated || t('已經是目標語言。');
      place();
    } catch (_error) {
      if (!current()) return;
      body.textContent = t(_error.message?.includes('TRANSLATION_DISABLED') ? '請在 VocaLume 桌面 App 開啟翻譯。' : '翻譯失敗，請再試一次。');
    }
  }
  const swaps = new Set();
  function swapAt(x, y) {
    for (const swap of swaps) {
      if (!swapAlive(swap)) { undoSwap(swap); continue; }
      for (const slot of swap.slots) {
        if (!slot.length) continue;
        const range = document.createRange();
        range.setStart(slot.node, slot.start);
        range.setEnd(slot.node, slot.start + slot.length);
        if ([...range.getClientRects()].some(rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)) return swap;
      }
    }
    return null;
  }
  let selectionGeneration = 0, selectionRoute;
  function expireSelection() {
    if (selectionRoute !== undefined && selectionRoute !== location.href) restoreSelections();
  }
  function routeChanged() {
    expireSelection();
    if (page.active && page.route !== location.href) advancePageRoute();
  }
  addEventListener('popstate', routeChanged);
  addEventListener('hashchange', routeChanged);
  window.navigation?.addEventListener('currententrychange', routeChanged);
  function undoSwap(swap) { if (swaps.delete(swap)) restoreSwap(swap); }
  function restoreSelections() {
    selectionGeneration++; selectionRoute = undefined;
    for (const swap of swaps) undoSwap(swap);
    selectionAnchor = null;
    removeSelectionUi(); closeBubble(); hidePill('selection');
  }
  async function replaceSelection(groups) {
    selectionAnchor = groups[0][0].node.parentElement;
    getSelection().removeAllRanges();
    showPill('selection', () => [message(t('翻譯中…'))]);
    const generation = epoch, selection = selectionGeneration;
    const cancelled = () => generation !== epoch || selection !== selectionGeneration || !extensionOn || selectionRoute !== location.href;
    const results = await Promise.allSettled(groups.map(async slots => {
      const swap = await swapGroup(slots, {priority: true, local: true, cancelled});
      // A fast paragraph can finish before its neighbours. Register it at
      // once, so restoring or disabling the extension reverts it immediately.
      if (swap) {
        if (cancelled()) { restoreSwap(swap); return null; }
        swaps.add(swap);
      }
      return swap;
    }));
    if (cancelled()) { expireSelection(); return; }
    const done = results.map(result => result.value).filter(swap => swaps.has(swap));
    if (!done.length) {
      const failed = results.some(result => result.status === 'rejected');
      showPill('selection', () => [message(results.some(r => r.reason?.message?.includes('TRANSLATION_DISABLED')) ? t('請在 VocaLume 桌面 App 開啟翻譯。') : failed ? t('翻譯失敗，請再試一次。') : t('已經是目標語言。'))]);
      return;
    }
    showPill('selection', () => {
      const copy = button(t('複製譯文'), async () => {
        // A site can reuse the same nodes, or the reader can undo just one group.
        if (cancelled()) return;
        const text = done.filter(swap => swaps.has(swap) && swapAlive(swap))
          .map(swap => swap.translated).join('\n');
        copy.textContent = t('複製譯文');
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          copy.textContent = t('已複製');
        } catch { /* Leave the copy action available if permission was denied. */ }
      });
      const restore = button(t('還原原文'), restoreSelections);
      const failed = results.some(result => result.status === 'rejected') ? [message(t('翻譯失敗，請再試一次。'))] : [];
      return [...failed, restore, copy];
    });
  }
  document.addEventListener('click', event => {
    if (!swaps.size || event.button !== 0 || event.composedPath().includes(ui?.host) || getSelection()?.toString()) return;
    if (event.target.closest?.('a,button,[role="button"]')) return;
    const swap = swapAt(event.clientX, event.clientY);
    if (!swap) return;
    event.preventDefault(); event.stopPropagation();
    undoSwap(swap);
    if (!swaps.size) hidePill('selection');
  }, true);
  function translateSelection(text) {
    expireSelection();
    const live = selectedText(), value = text || live;
    if (typeof value !== 'string' || !value || (text && live && text.trim() !== live)) return false;
    const range = live && getSelection().getRangeAt(0);
    const groups = range ? textGroups(range.commonAncestorContainer, range) : [];
    // Supersede pending writes, while keeping completed swaps undoable.
    selectionGeneration++; selectionRoute = location.href;
    removeSelectionUi(); closeBubble(); hidePill('selection');
    // Without a live selection there is nothing to replace, so show the floating card.
    if (groups.length && !page.active && !range.commonAncestorContainer.parentElement?.closest('[contenteditable]')) replaceSelection(groups);
    else showTranslation(value, selectionRect(), range ? range.cloneRange() : null);
    return true;
  }
  // Adapted from Sakutto 1.15.2 src/dom/overlay.ts (selectionIconBox).
  // Copyright (c) 2026 jammaru. MIT, see vendor/SAKUTTO-LICENSE.txt.
  function selectionIconBox(anchor, viewport) {
    const size = 28; // VocaLume .fab
    if (viewport.width < size || viewport.height < size) return null;
    const gap = 6;
    const margin = Math.min(8, (viewport.width - size) / 2, (viewport.height - size) / 2);
    const width = Math.max(viewport.width, size + margin * 2);
    const height = Math.max(viewport.height, size + margin * 2);
    const overlaps = (left, top) =>
      left < anchor.right &&
      left + size > anchor.left &&
      top < anchor.bottom &&
      top + size > anchor.top;

    let left = anchor.right + gap;
    let top = anchor.top + (anchor.height - size) / 2;

    if (left + size > width - margin || overlaps(left, top)) {
      left = anchor.right - size;
      top = anchor.bottom + gap;
    }
    if (top + size > height - margin) {
      const above = anchor.top - size - gap;
      top = above >= margin ? above : anchor.bottom + gap;
    }

    left = Math.min(Math.max(left, margin), width - size - margin);
    top = Math.min(Math.max(top, margin), height - size - margin);

    if (overlaps(left, top)) {
      const below = anchor.bottom + gap;
      const above = anchor.top - size - gap;
      if (below + size <= height - margin) top = below;
      else if (above >= margin) top = above;
      left = Math.min(Math.max(anchor.left, margin), width - size - margin);
      top = Math.min(Math.max(top, margin), height - size - margin);
    }

    // Tall selections may have no vertical gap. Try the left edge as well.
    if (overlaps(left, top)) {
      if (anchor.left - gap - size >= margin) left = anchor.left - gap - size;
      else if (anchor.right + gap + size <= width - margin) left = anchor.right + gap;
      else if (anchor.bottom + size <= viewport.height) top = anchor.bottom;
      else if (anchor.top >= size) top = anchor.top - size;
      else if (anchor.left >= size) left = anchor.left - size;
      else if (anchor.right + size <= viewport.width) left = anchor.right;
      else return null; // Keep the selection legible, menu and keyboard remain available.
    }
    return { left, top };
  }
  document.addEventListener('mouseup', event => {
    if (event.button !== 0 || event.composedPath().includes(ui?.host)) return;
    const route = location.href, generation = epoch;
    const current = () => route === location.href && generation === epoch && extensionOn;
    setTimeout(() => {
      if (!current()) return;
      removeSelectionUi();
      if (!extensionOn || !settings.selectionButton) return;
      const text = selectedText();
      const rect = text && selectionRect();
      if (!rect || !T.directionFor(text, settings.target, pageLang())) return;
      const position = selectionIconBox(rect, {width: innerWidth, height: innerHeight});
      if (!position) return;
      fab = document.createElement('button');
      fab.className = 'fab'; fab.type = 'button'; fab.textContent = '譯';
      fab.title = t('翻譯選取文字');
      fab.style.left = position.left + 'px';
      fab.style.top = position.top + 'px';
      fab.addEventListener('mousedown', event2 => event2.preventDefault());
      // Reaching for the button already asks the App for its model. Selecting text alone does not.
      fab.addEventListener('pointerenter', () => { if (current() && settings.desktop) requestLanes(); }, {once: true});
      fab.addEventListener('click', () => {
        if (current() && selectedText() === text) translateSelection(text);
        else removeSelectionUi();
      });
      uiRoot().shadow.append(fab);
    }, 10);
  }, true);
  document.addEventListener('mousedown', event => {
    if (event.composedPath().includes(ui?.host)) return;
    removeSelectionUi();
    closeBubble();
  }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') { removeSelectionUi(); closeBubble(); } }, true);
  addEventListener('scroll', event => {
    removeSelectionUi();
    if (bubble && !event.composedPath().includes(ui?.host)) closeBubble();
  }, {capture: true, passive: true});
  addEventListener('resize', () => { removeSelectionUi(); closeBubble(); });

  // ---------- translated subtitles for streaming video (anime, dramas, films) ----------
  // Text containers the players draw their own subtitles into.
  const SUBTITLE_SELECTORS = [
    '.player-timedtext-text-container', // Netflix
    '.dss-subtitle-renderer-cue-window', '.dss-subtitle-renderer-line', // Disney+
    '.atvwebplayersdk-captions-text', // Prime Video
    '.bmpui-ui-subtitle-overlay .bmpui-ui-subtitle-label', '.bmpui-subtitle-region-container', // Bitmovin (Crunchyroll and others)
    '.css-1u7zfla', '[data-testid="vilos-subtitles"]', // Crunchyroll
    '.bpx-player-subtitle-panel-text', '.bilibili-player-video-subtitle .subtitle-item-text', // Bilibili
    '.ani-player-subtitle', '#ani_video .vjs-text-track-display', // 巴哈姆特動畫瘋
    '.com-vod-VODSubtitle', '[class*="SubtitleText"]', // ABEMA and others
    '.CaptionBox', '.closed-caption-container', // Hulu
    '.vjs-text-track-cue', '.jw-text-track-cue', '.plyr__caption', '.shaka-text-container', '.dplayer-subtitle', '.art-subtitle', '.xgplayer-subtitle', '.prism-cc', '.mejs__captions-text', '.flowplayer .fp-captions'
  ];
  const SUBTITLE_QUERY = SUBTITLE_SELECTORS.join(',');
  const SUBTITLE_HIDDEN_CLASS = 'vlr-original-caption-hidden';
  const supportsReaderSubtitles = !/(^|\.)youtube(?:-nocookie)?\.com$/u.test(host);
  const subs = {timer: 0, last: '', shown: '', request: 0, overlay: null, hiddenNodes: new Set(), hiddenTracks: new Set()};
  const isVisible = element => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight;
  };
  function largestVideo() {
    let best = null, area = 0;
    for (const video of document.querySelectorAll('video')) {
      const rect = video.getBoundingClientRect();
      const size = rect.width * rect.height;
      if (size > area && rect.width > 160) { best = video; area = size; }
    }
    return best;
  }
  function currentSubtitle() {
    // Scan the document once, then preserve the player-selector precedence on the
    // small set of matching caption elements.
    const candidates = [...document.querySelectorAll(SUBTITLE_QUERY)].filter(node => !node.closest('[data-vlr]') && isVisible(node));
    for (const selector of SUBTITLE_SELECTORS) {
      if (!candidates.length) break;
      const nodes = candidates.filter(node => node.matches(selector));
      const text = T.cleanSubtitle(nodes.map(node => T.elementText(node)).filter(Boolean).join('\n'));
      if (text) return {text, element: nodes[0], nodes};
    }
    for (const video of document.querySelectorAll('video')) {
      for (const track of video.textTracks || []) {
        if (track.mode === 'disabled' || !track.activeCues?.length) continue;
        const text = T.cleanSubtitle([...track.activeCues].map(cue => String(cue.text || '').replace(/<[^>]+>/gu, '')).join('\n'));
        if (text) return {text, element: null, video, track};
      }
    }
    return null;
  }
  function subtitleOverlay() {
    const parent = document.fullscreenElement || document.webkitFullscreenElement || document.documentElement;
    const overlay = subs.overlay || document.createElement('div');
    if (!subs.overlay) {
      overlay.setAttribute('data-vlr', '');
      overlay.className = 'vlr-subtitle';
      overlay.setAttribute('aria-live', 'polite');
      subs.overlay = overlay;
    }
    if (overlay.parentNode !== parent) parent.append(overlay);
    return overlay;
  }
  function placeSubtitle(found) {
    const overlay = subtitleOverlay();
    const video = found?.video || largestVideo();
    const videoRect = video?.getBoundingClientRect() || {left: 0, width: innerWidth, top: 0, bottom: innerHeight, height: innerHeight};
    const size = Math.max(15, Math.min(38, videoRect.height * 0.042));
    overlay.style.fontSize = size + 'px';
    overlay.style.maxWidth = Math.max(240, videoRect.width * 0.9) + 'px';
    overlay.style.left = (videoRect.left + videoRect.width / 2) + 'px';
    const replace = settings.subtitles.mode === 'replace';
    const anchor = found?.element?.getBoundingClientRect();
    const bottom = anchor && !replace
      ? innerHeight - anchor.top + 6
      : innerHeight - (Math.min(videoRect.bottom, innerHeight) - videoRect.height * 0.08);
    overlay.style.bottom = Math.max(8, bottom) + 'px';
  }
  function setOriginalHidden(found) {
    const replace = Boolean(found) && settings.subtitles.mode === 'replace';
    const nodes = replace ? found.nodes || [] : [];
    const track = replace ? found.track : null;
    for (const node of subs.hiddenNodes) {
      if (nodes.includes(node)) continue;
      node.classList.remove(SUBTITLE_HIDDEN_CLASS);
      subs.hiddenNodes.delete(node);
    }
    for (const node of nodes) {
      if (subs.hiddenNodes.has(node)) continue;
      node.classList.add(SUBTITLE_HIDDEN_CLASS);
      subs.hiddenNodes.add(node);
    }
    for (const hidden of subs.hiddenTracks) {
      if (hidden === track) continue;
      if (hidden.mode === 'hidden') hidden.mode = 'showing';
      subs.hiddenTracks.delete(hidden);
    }
    if (track?.mode === 'showing') { track.mode = 'hidden'; subs.hiddenTracks.add(track); }
  }
  function showSubtitle(found) {
    placeSubtitle(found);
    const fullscreen = document.fullscreenElement || document.webkitFullscreenElement;
    const canOverlay = fullscreen?.tagName !== 'VIDEO';
    subs.overlay.hidden = !canOverlay;
    setOriginalHidden(canOverlay ? found : null);
  }
  function subtitleLanguage(found) {
    // A player's selected track may be Japanese even on a Chinese site.
    // Use the existing script rules; metadata only resolves ambiguities.
    if (!found) return '';
    return T.pageLanguage(found.track?.language) ||
      T.pageLanguage(found.element?.closest('[lang]')?.lang) || T.pageLanguage(pageLang());
  }
  // A player can rewrite the same DOM node or native cue while we are off.
  // Compare only at stop and resume. No polling, text or strong DOM reference
  // is retained while paused. This local change marker is never persisted.
  function cueRevision(text) {
    let revision = 2166136261;
    for (let i = 0; i < text.length; i++) revision = Math.imul(revision ^ text.charCodeAt(i), 16777619);
    return revision;
  }
  async function tickSubtitles() {
    if (contextLost || !window.__vocalumeReader?.alive()) {
      contextLost = true;
      extensionOn = false;
      applySubtitleSettings();
      return;
    }
    if (!extensionOn || !supportsReaderSubtitles || !settings.subtitles.enabled || document.hidden) return;
    const found = currentSubtitle();
    const text = found?.text || '';
    const cue = found?.track?.activeCues?.[0] || found?.element;
    if (subs.stopped) {
      // Do not keep text while off. A new cue (even the same words) can
      // start immediately. A reused caption element can change in place.
      const same = cue && cue === subs.stopped.cue.deref();
      if (same && (subs.last ? subs.last === text : subs.stopped.revision === cueRevision(text))) {
        subs.last = text;
        return;
      }
      subs.stopped = null;
      subs.last = '';
    }
    subs.cue = cue;
    const lang = subtitleLanguage(found);
    if (text === subs.last && lang === subs.lang) { if (text && subs.shown) showSubtitle(found); return; }
    const requestId = ++subs.request;
    subs.last = text;
    subs.lang = lang;
    // Never leave the previous line's translation under a new line while it loads.
    subs.shown = '';
    if (subs.overlay) subs.overlay.hidden = true;
    setOriginalHidden(null);
    if (!text) return;
    const show = (value, pending) => {
      if (!extensionOn || contextLost || !value || requestId !== subs.request || document.hidden) return;
      const latest = currentSubtitle();
      if (latest?.text !== text || subtitleLanguage(latest) !== lang) {
        subs.last = ''; subs.shown = '';
        if (subs.overlay) subs.overlay.hidden = true;
        setOriginalHidden(null);
        return;
      }
      const overlay = subtitleOverlay();
      const line = document.createElement('span');
      line.className = 'vlr-subtitle-line';
      line.textContent = value + (pending ? '…' : '');
      overlay.setAttribute('aria-live', pending ? 'off' : 'polite');
      overlay.replaceChildren(line);
      subs.shown = text;
      showSubtitle(latest);
    };
    try {
      // Replacement mode must keep the original visible until success.
      const onPreview = settings.subtitles.mode === 'replace' ? undefined : value => show(value, true);
      const translated = await translate(text, {priority: true, lang, onPreview});
      if (translated && !document.hidden) { show(translated, false); return; }
    } catch (_error) { /* the next cue will try again */ }
    if (requestId === subs.request) {
      if (document.hidden) subs.last = '';
      subs.shown = '';
      if (subs.overlay) subs.overlay.hidden = true;
      setOriginalHidden(null);
    }
  }
  // Listen for native TextTrack transitions as soon as the browser has
  // them. Retain polling for custom players, inserted tracks and fallback.
  const watchedTracks = new Set();
  function watchTextTracks() {
    if (!extensionOn || contextLost || !settings.subtitles.enabled) return;
    const tracks = new Set();
    for (const video of document.querySelectorAll('video')) {
      for (const track of video.textTracks || []) if (track.addEventListener) tracks.add(track);
    }
    for (const track of watchedTracks) if (!tracks.has(track)) {
      track.removeEventListener('cuechange', tickSubtitles);
      watchedTracks.delete(track);
    }
    for (const track of tracks) if (!watchedTracks.has(track)) {
      track.addEventListener('cuechange', tickSubtitles);
      watchedTracks.add(track);
    }
  }
  function applySubtitleSettings(changingEngine = false) {
    // YouTube has VocaLume's own caption mode; leave it alone here.
    clearInterval(subs.timer);
    for (const track of watchedTracks) track.removeEventListener('cuechange', tickSubtitles);
    watchedTracks.clear();
    subs.request++;
    if ((!extensionOn || changingEngine) && subs.cue) {
      subs.stopped = {cue: new WeakRef(subs.cue), revision: cueRevision(subs.last)};
    }
    subs.cue = null;
    subs.last = ''; subs.shown = '';
    subs.overlay?.remove(); subs.overlay = null;
    setOriginalHidden(null);
    if (extensionOn && !contextLost && supportsReaderSubtitles && settings.subtitles.enabled) {
      watchTextTracks();
      tickSubtitles();
      let ticks = 0;
      subs.timer = setInterval(() => {
        if (++ticks % 8 === 0 && !document.hidden) watchTextTracks();
        return tickSubtitles();
      }, 250);
    }
  }

  // ---------- manga and other text in images: on-screen OCR ----------
  const manga = {revision: 0, layer: null, shadow: null, items: [], frame: null, port: null, framePromise: null, requests: new Map(), frameQueued: 0, nextId: 1};
  function mangaLayer() {
    if (manga.layer?.isConnected) return manga.shadow;
    const layer = document.createElement('vocalume-reader-layer');
    layer.setAttribute('data-vlr', '');
    layer.style.cssText = 'position:fixed;inset:0;z-index:2147483645;pointer-events:none;display:block';
    manga.shadow = layer.attachShadow({mode: 'closed'});
    manga.shadow.innerHTML = `<style>
      .item{position:fixed;pointer-events:auto;box-sizing:border-box;display:flex;align-items:center;justify-content:center;text-align:center;overflow:hidden;
        background:rgba(255,255,255,.96);color:#111;border-radius:8px;box-shadow:0 0 0 1px rgba(0,0,0,.08);padding:2px 3px;cursor:pointer;
        font-family:"PingFang TC","Noto Sans TC","Microsoft JhengHei","Hiragino Sans","Noto Sans JP",system-ui,sans-serif;font-weight:600;line-height:1.25;word-break:break-word;white-space:pre-wrap}
      .item.vertical{writing-mode:vertical-rl;text-orientation:upright;line-height:1.15}
      .item.pending{background:rgba(255,255,255,.55);color:transparent;box-shadow:0 0 0 2px rgba(37,99,235,.55)}
      .item.original{background:transparent;color:transparent;box-shadow:0 0 0 2px rgba(37,99,235,.7)}
      .item.bubble{display:block;padding:0;border-radius:0;box-shadow:none;background-color:transparent;background-repeat:no-repeat;background-size:100% 100%}
      .item.bubble .text{position:absolute;box-sizing:border-box;display:flex;align-items:center;justify-content:center;text-align:center;overflow:hidden;color:inherit}
      .item.bubble.vertical{writing-mode:horizontal-tb}
      .item.bubble .text.vertical{writing-mode:vertical-rl;text-orientation:upright;line-height:1.15}
      .item.bubble.pending{background-image:none!important;background-color:transparent;box-shadow:0 0 0 2px rgba(37,99,235,.55)}
      .item.bubble.original{background-image:none!important;box-shadow:none}
      .item.bubble.original .text{color:transparent}
    </style>`;
    document.documentElement.append(layer);
    manga.layer = layer;
    addEventListener('scroll', positionManga, {capture: true, passive: true});
    addEventListener('resize', positionManga, {passive: true});
    return manga.shadow;
  }
  let positionFrame = 0;
  function positionManga() {
    if (positionFrame) return;
    positionFrame = requestAnimationFrame(() => {
      positionFrame = 0;
      for (const item of manga.items) {
        const anchor = item.anchor;
        if (!anchor.isConnected) { item.element.hidden = true; continue; }
        const rect = anchor === document.documentElement
          ? {left: -scrollX + item.docX, top: -scrollY + item.docY, width: 1, height: 1}
          : anchor.getBoundingClientRect();
        const left = anchor === document.documentElement ? rect.left : rect.left + item.fx * rect.width;
        const topPx = anchor === document.documentElement ? rect.top : rect.top + item.fy * rect.height;
        const width = anchor === document.documentElement ? item.w : item.fw * rect.width;
        const height = anchor === document.documentElement ? item.h : item.fh * rect.height;
        Object.assign(item.element.style, {left: left + 'px', top: topPx + 'px', width: width + 'px', height: height + 'px'});
        item.element.hidden = width < 4 || height < 4;
      }
    });
  }
  function clearManga() {
    cancelArea?.(false);
    try { manga.port?.postMessage({type:'cancel'}); } catch {}
    // Late OCR messages must not re-create boxes after a language change,
    // a glossary change, clearing the image or switching the extension off.
    manga.revision++;
    for (const finish of manga.requests.values()) finish({type:'cancel'});
    manga.requests.clear();
    if (!extensionOn) {
      manga.port?.close();
      manga.frame?.remove();
      manga.port = manga.frame = manga.framePromise = null;
    }
    for (const item of manga.items) item.element.remove();
    manga.items = [];
    hidePill('manga');
  }
  function anchorAt(x, y) {
    manga.layer && (manga.layer.style.display = 'none');
    const stack = document.elementsFromPoint(Math.max(0, Math.min(innerWidth - 1, x)), Math.max(0, Math.min(innerHeight - 1, y)));
    manga.layer && (manga.layer.style.display = 'block');
    return stack.find(element => /^(IMG|CANVAS|VIDEO|PICTURE|svg)$/iu.test(element.tagName) && !element.closest('[data-vlr]')) || null;
  }
  function fitText(element, preferred) {
    let size = Math.max(9, Math.min(30, preferred));
    element.style.fontSize = size + 'px';
    while (size > 9 && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1)) {
      size -= 1;
      element.style.fontSize = size + 'px';
    }
  }
  function addMangaItem(block) {
    const shadow = mangaLayer();
    const pad = Math.max(3, block.glyph * 0.25);
    // Inside a detected speech bubble, paint the bubble's own colour over the lettering and
    // set the translation in the space the bubble leaves; otherwise cover the text box.
    const bubble = block.bubble?.maskUrl?.startsWith('data:image/png') ? block.bubble : null;
    const box = bubble ? bubble.box : {x: block.box.x - pad, y: block.box.y - pad, w: block.box.w + pad * 2, h: block.box.h + pad * 2};
    const element = document.createElement('div');
    element.className = bubble ? 'item bubble pending' : 'item pending';
    element.title = block.text;
    let textEl = element, textBox = box;
    if (bubble) {
      element.style.backgroundImage = `url("${bubble.maskUrl}")`;
      element.style.color = bubble.ink;
      textEl = document.createElement('span');
      textEl.className = 'text';
      textBox = bubble.text;
      Object.assign(textEl.style, {left: `${(textBox.x - box.x) / box.w * 100}%`, top: `${(textBox.y - box.y) / box.h * 100}%`, width: `${textBox.w / box.w * 100}%`, height: `${textBox.h / box.h * 100}%`});
      element.append(textEl);
    }
    const anchor = anchorAt(box.x + box.w / 2, box.y + box.h / 2) || document.documentElement;
    const item = {element, textEl, block, anchor, w: box.w, h: box.h, tw: textBox.w, th: textBox.h, docX: box.x + scrollX, docY: box.y + scrollY};
    if (anchor !== document.documentElement) {
      const rect = anchor.getBoundingClientRect();
      Object.assign(item, {fx: (box.x - rect.left) / rect.width, fy: (box.y - rect.top) / rect.height, fw: box.w / rect.width, fh: box.h / rect.height});
    }
    element.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      element.classList.toggle('original');
    });
    shadow.append(element);
    manga.items.push(item);
    return item;
  }
  function ocrFrame() {
    if (manga.framePromise && manga.frame?.isConnected) return manga.framePromise;
    manga.frame?.remove();
    const frame = document.createElement('iframe');
    frame.setAttribute('data-vlr', '');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none';
    const src = chrome.runtime.getURL('reader/ocr.html');
    frame.src = src;
    manga.frame = frame;
    manga.framePromise = new Promise((resolve, reject) => {
      frame.addEventListener('load', () => {
        // The page can mutate an iframe's src. Only transfer to the original extension origin.
        if (manga.frame !== frame || !frame.isConnected || frame.src !== src) {
          reject(new Error('OCR frame changed'));
          return;
        }
        const channel = new MessageChannel();
        channel.port1.onmessage = event => manga.requests.get(event.data?.id)?.(event.data);
        frame.contentWindow.postMessage({type: 'vocalume-ocr-port'}, new URL(src).origin, [channel.port2]);
        manga.port = channel.port1;
        resolve(channel.port1);
      }, {once: true});
      frame.addEventListener('error', reject, {once: true});
    });
    document.documentElement.append(frame);
    return manga.framePromise.catch(error => {
      if (manga.frame === frame) {
        frame.remove();
        manga.frame = manga.framePromise = null;
      }
      throw error;
    });
  }
  // Manual only. Keep controls in the isolated world, never in the page's
  // editable DOM. A screen rectangle belongs to one viewport and one route.
  let cancelArea = null;
  function hasField(box) {
    if (document.designMode === 'on') return true;
    const fields = 'input:not([type=hidden]),textarea,select,[contenteditable]:not([contenteditable=false i]),[role=textbox i],[role=searchbox i],[role=combobox i],iframe';
    for (const node of document.querySelectorAll(fields)) {
      const rect = node.getBoundingClientRect();
      if (rect.width && rect.height && rect.left < box.x + box.w && rect.right > box.x &&
          rect.top < box.y + box.h && rect.bottom > box.y) return true;
    }
    return false;
  }
  function beginRegion() {
    if (!top || !extensionOn || document.hidden || (window.visualViewport?.scale || 1) !== 1) return false;
    cancelArea?.();
    const {innerWidth: vw, innerHeight: vh, scrollX: sx, scrollY: sy} = window;
    const href = location.href, focus = document.activeElement;
    const host = document.createElement('vocalume-reader-area');
    host.setAttribute('data-vlr', '');
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;display:block!important;z-index:2147483647!important';
    const shadow = host.attachShadow({mode:'closed'});
    shadow.innerHTML = `<style>
      .surface{position:absolute;inset:0;cursor:crosshair;touch-action:none;user-select:none;outline:none;overflow:hidden;color:#fff;
        font:600 14px/1.5 system-ui,sans-serif;background:#10203840}
      .label{display:flex;align-items:center;gap:10px;position:absolute;top:12px;left:50%;transform:translateX(-50%);box-sizing:border-box;
        padding:8px 12px;border-radius:12px;background:#101d32f5;max-width:calc(100% - 16px);width:max-content;box-shadow:0 2px 12px #0003}
      button{font:inherit;color:white;background:transparent;cursor:pointer;border:1px solid #ffffff66;border-radius:8px;min-width:36px;min-height:36px}
      .frame{position:absolute;pointer-events:none;outline:2px solid #73f2ca;box-shadow:0 0 0 1px #173746,0 0 0 100vmax #0f203777}
      .marker{position:absolute;width:10px;height:10px;border-radius:100%;transform:translate(-50%,-50%);background:#73f2ca;outline:2px solid #102038;pointer-events:none}
    </style><div class="surface" role="dialog" aria-modal="true" aria-labelledby="vlr-hint" tabindex="-1">
      <div class="frame" hidden></div><div class="marker"></div><div class="label"><span id="vlr-hint"></span><button type="button">×</button></div>
    </div>`;
    const surface = shadow.querySelector('.surface'), mark = shadow.querySelector('.marker'), rect = shadow.querySelector('.frame');
    const exit = shadow.querySelector('button'), label = shadow.querySelector('.label');
    shadow.querySelector('#vlr-hint').textContent = t('拖曳框選文字。方向鍵移動，按 Enter 選兩角，Esc 取消。');
    exit.setAttribute('aria-label', t('關閉'));
    document.documentElement.append(host);
    const controller = new AbortController(), {signal} = controller;
    const options = {signal, capture:true};
    let x = Math.round(vw/2), y = Math.round(vh/2), origin, pointer, accepted = false, finished = false;
    const valid = () => extensionOn && !signal.aborted && !document.hidden && location.href === href &&
      scrollX === sx && scrollY === sy && innerWidth === vw && innerHeight === vh && (window.visualViewport?.scale || 1) === 1;
    function remove() {
      host.remove();
      if (focus?.isConnected && document.activeElement === document.body) focus.focus?.({preventScroll:true});
    }
    function cancel(clear = true) {
      if (finished) return;
      finished = true;
      controller.abort();
      if (cancelArea === cancel) cancelArea = null;
      remove();
      if (accepted && clear !== false) clearManga();
    }
    cancelArea = cancel;
    const bounds = () => ({x:Math.min(x, origin.x),y:Math.min(y, origin.y),w:Math.abs(x-origin.x),h:Math.abs(y-origin.y)});
    function move(px, py) {
      x = Math.max(0, Math.min(vw, Math.round(px)));
      y = Math.max(0, Math.min(vh, Math.round(py)));
      mark.style.left = x + 'px'; mark.style.top = y + 'px';
      if (!origin) return;
      const box = bounds();
      rect.hidden = false;
      surface.style.background = 'transparent';
      Object.assign(rect.style, {left:box.x+'px',top:box.y+'px',width:box.w+'px',height:box.h+'px'});
      label.style.top = box.y < 80 && box.y + box.h < vh - 80 ? 'auto' : '12px';
      label.style.bottom = label.style.top === 'auto' ? '12px' : 'auto';
    }
    function accept() {
      if (accepted || !origin || !valid()) return cancel();
      const area = bounds();
      if (area.w < 8 || area.h < 8) { origin = null; rect.hidden = true; surface.style.background = ''; return; }
      if (hasField(area)) {
        cancel();
        showPill('manga', () => [message(t('此區域包含輸入欄位，請重新框選。'))]);
        return;
      }
      accepted = true;
      // Keep the hit target through pointerup's compatibility click.
      requestAnimationFrame(async () => {
        remove();
        if (!valid()) return cancel();
        try { await runManga({area:{...area,vw,vh},valid}); }
        catch { if (valid()) showPill('manga', () => [message(t('翻譯失敗，請再試一次。'))]); }
        finally {
          finished = true; controller.abort();
          if (cancelArea === cancel) cancelArea = null;
        }
      });
    }
    move(x,y);
    surface.focus({preventScroll:true});
    exit.addEventListener('click', cancel, {signal});
    surface.addEventListener('contextmenu', e => { e.preventDefault(); cancel(); }, {signal});
    surface.addEventListener('pointerdown', e => {
      if (e.target === exit || e.button !== 0 || !e.isTrusted || accepted || !e.isPrimary) return;
      e.preventDefault();
      pointer = e.pointerId; surface.setPointerCapture(pointer);
      origin = null; move(e.clientX,e.clientY); origin = {x,y};
    }, {signal});
    surface.addEventListener('pointermove', e => {
      if (e.isTrusted && pointer === e.pointerId && !accepted) move(e.clientX,e.clientY);
    }, {signal});
    surface.addEventListener('pointerup', e => {
      if (!e.isTrusted || pointer !== e.pointerId) return;
      pointer = undefined; move(e.clientX,e.clientY); accept();
    }, {signal});
    surface.addEventListener('pointercancel', cancel, {signal});
    window.addEventListener('keydown', e => {
      if (!e.isTrusted || e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cancel(); return; }
      if (accepted || e.altKey || e.ctrlKey || e.metaKey) return;
      const arrows = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]};
      if (!['Tab','Enter',' '].includes(e.key) && !Object.hasOwn(arrows, e.key)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.key === 'Tab') { (shadow.activeElement === exit ? surface : exit).focus({preventScroll:true}); return; }
      if (e.key === 'Enter' || e.key === ' ') {
        if (shadow.activeElement === exit) cancel();
        else if (!e.repeat) { if (origin) accept(); else origin = {x,y}; }
        return;
      }
      const step = e.shiftKey ? 1 : 16, [dx,dy] = arrows[e.key];
      move(x+dx*step, y+dy*step);
    }, options);
    for (const event of ['pagehide','popstate','hashchange','resize','scroll','visibilitychange'])
      window.addEventListener(event, cancel, options);
    window.visualViewport?.addEventListener('resize', cancel, options);
    window.navigation?.addEventListener('navigate', cancel, options);
    return true;
  }
  async function runManga({srcUrl, area, valid} = {}) {
    await ready;
    const revision = manga.revision;
    const current = () => extensionOn && revision === manga.revision && (!area || valid());
    if (!current()) return;
    const unavailable = () => showPill('manga', () => [message(t('無法擷取畫面。請在這個分頁按 VocaLume 圖示、右鍵選單或快捷鍵再試一次。'))]);
    const viewport = {w:innerWidth, h:innerHeight};
    let crop = area || {x:0, y:0, ...viewport};
    let imageCurrent;
    if (!area && srcUrl !== undefined) {
      // An image action must never become a whole-screen action after a redraw.
      const image = srcUrl && [...document.images].filter(img => (img.currentSrc || img.src) === srcUrl && isVisible(img))
        .sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (!image) return unavailable();
      const rect = image.getBoundingClientRect(), href = location.href;
      const x = Math.max(0, rect.left), y = Math.max(0, rect.top);
      crop = {x, y, w: Math.min(innerWidth, rect.right) - x, h: Math.min(innerHeight, rect.bottom) - y};
      if (crop.w <= 0 || crop.h <= 0) return unavailable();
      imageCurrent = () => {
        if (!image.isConnected || (image.currentSrc || image.src) !== srcUrl || location.href !== href ||
            innerWidth !== viewport.w || innerHeight !== viewport.h) return false;
        const live = image.getBoundingClientRect();
        return ['left','right','top','bottom'].every(side => live[side] === rect[side]);
      };
    }
    if (!area) showPill('manga', () => [message(t('正在辨識畫面上的文字…'))]);
    // Hide our own overlays and the pill so the capture shows only the page.
    const hidden = [manga.layer, ui?.host].filter(Boolean);
    hidden.forEach(element => { element.style.visibility = 'hidden'; });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    let capture;
    try {
      if (current() && (!imageCurrent || imageCurrent()) && (!area || !hasField(area))) capture = await chrome.runtime.sendMessage({type:'reader-capture', ...(area && {area})});
    } catch (error) { capture = {ok: false, error: error.message}; }
    finally { hidden.forEach(element => { element.style.visibility = ''; }); }
    if (!current()) return;
    if (area && hasField(area)) { showPill('manga', () => [message(t('此區域包含輸入欄位，請重新框選。'))]); return; }
    if (area) showPill('manga', () => [message(t('正在辨識畫面上的文字…'))]);
    if (!capture?.ok || (imageCurrent && !imageCurrent())) return unavailable();
    // Drop earlier boxes that overlap the area being read again.
    manga.items = manga.items.filter(item => {
      const overlaps = item.element.getBoundingClientRect();
      const inside = overlaps.left < crop.x + crop.w && overlaps.right > crop.x && overlaps.top < crop.y + crop.h && overlaps.bottom > crop.y;
      if (inside) item.element.remove();
      return !inside;
    });
    const port = await ocrFrame();
    if (!current()) return;
    if (imageCurrent && !imageCurrent()) return unavailable();
    const id = manga.nextId++;
    const placed = new Map();
    let failed = 0;
    const finished = new Promise(resolve => {
      manga.requests.set(id, data => {
        if (!current() || data.type === 'cancel') { manga.requests.delete(id); resolve({type:'cancel'}); return; }
        if (data.type === 'progress') {
          const percent = Math.round(100 * data.loaded / Math.max(1, data.total));
          showPill('manga', () => [message(t('第一次使用要下載文字辨識模型（23 MB）… {percent}%', {percent}))]);
        } else if (data.type === 'blocks') {
          if (!data.blocks.length) { showPill('manga', () => [message(t('畫面上沒有找到可翻譯的文字。'))]); return; }
          showPill('manga', () => [message(t('找到 {count} 個對話框，翻譯中…', {count: data.blocks.length}))]);
          data.blocks.forEach((block, index) => placed.set(index, addMangaItem(block)));
          positionManga();
        } else if (data.type === 'translation') {
          const item = placed.get(data.index);
          if (!item) return;
          if (data.failed) failed++;
          item.element.classList.remove('pending');
          item.textEl.textContent = data.text || item.block.text;
          const vertical = item.block.vertical && /^(zh|ja)$/u.test(settings.target) && (item.block.bubble ? item.th >= item.tw * 0.8 : item.th > item.tw * 1.3);
          item.textEl.classList.toggle('vertical', vertical);
          fitText(item.textEl, item.block.glyph * 0.95);
        } else if (data.type === 'done' || data.type === 'error') {
          manga.requests.delete(id);
          resolve(data);
        }
      });
    });
    port.postMessage({id, type: 'ocr', dataUrl: capture.text, crop, region:!!area, viewport, target: settings.target, lang: pageLang(), glossary: settings.glossary});
    capture = null;
    const result = await finished;
    if (!current()) return;
    if (result.type === 'error') showPill('manga', () => [message(t('翻譯失敗，請再試一次。')), button(t('清除譯文'), clearManga)]);
    else if (failed) showPill('manga', () => [message(t('部分文字未能翻譯，已保留原文。')), button(t('清除譯文'), clearManga)]);
    else if (area && placed.size) showPill('manga', () => [message(t('已翻譯框選區域，點一下譯文可看原文。')), button(t('清除譯文'), clearManga)]);
    else if (placed.size) showPill('manga', () => [message(t('漫畫翻譯完成：{count} 個對話框。點一下譯文可看原文。', {count: placed.size})), button(t('清除漫畫譯文'), clearManga)]);
  }

  // Never read provider profiles into reader settings or include them in
  // cache keys. The worker also signals desktop changes without a payload.
  function invalidateTranslations() {
    epoch++;
    activeSelections.clear(); memo.clear(); looks.clear(); unread.clear(); previews.clear();
    restoreSelections(); clearManga();
    for (const job of urgent.splice(0)) job.reject(new Error('cancelled'));
  }
  function resetTranslator() {
    lanes = 0;
    invalidateTranslations();
    if (page.active) stopPage();
    applySubtitleSettings(true);
  }

  // ---------- commands from the popup, context menu and shortcuts ----------
  chrome.runtime.onMessage.addListener(function readerCommand(payload, sender, reply) {
    if (payload?.type === 'reader-translator-changed') {
      if (sender?.id !== chrome.runtime.id || sender.tab) return;
      if (initialChanges) { epoch++; autoOnLoad = false; }
      else resetTranslator();
      return;
    }
    if (initialChanges && ['reader-state', 'reader-manga-clear', 'reader-page', 'reader-manga', 'reader-region', 'reader-selection'].includes(payload?.type)) {
      const pendingEpoch = epoch;
      ready.then(() => {
        if (pendingEpoch !== epoch && payload.type !== 'reader-state') {
          reply?.({ok:false, off:true});
          return;
        }
        readerCommand(payload, sender, reply);
      });
      return top;
    }
    if (!extensionOn && payload?.type?.startsWith?.('reader-') && payload.type !== 'reader-state') { reply?.({ok: false, off: true}); return; }
    switch (payload?.type) {
      case 'reader-preview':
        if (typeof payload.value === 'string') previews.get(payload.id)?.(payload.value);
        return;
      case 'reader-page': {
        const respond = () => { if (top) reply?.({ok: true, active: page.active, mode: page.mode}); };
        if (payload.action === 'restore' || (payload.action === 'toggle' && page.active)) { stopPage(true); respond(); return; }
        if (payload.action === 'mode') { setPageMode(payload.mode); respond(); return; }
        startPage(payload.mode, true).then(respond, () => { if (top) reply?.({ok: false}); });
        return top;
      }
      case 'reader-selection':
        if (!translateSelection(payload.text) && payload.text === undefined && top && !getSelection()?.toString()) reply?.({ok: false});
        else reply?.({ok: true});
        return;
      case 'reader-region':
        reply?.({ok: sender?.id === chrome.runtime.id && !sender.tab && beginRegion()});
        return;
      case 'reader-manga':
        cancelArea?.();
        if (top || payload.frame === true) runManga({srcUrl:payload.srcUrl ?? (typeof payload.frame === 'boolean' ? '' : undefined)}).catch(() => {});
        reply?.({ok: true});
        return;
      case 'reader-manga-clear':
        clearManga(); reply?.({ok: true});
        return;
      case 'reader-state':
        if (top) reply?.({ok: true, active: page.active, mode: page.mode, done: page.done, total: page.blocks.size, pending: page.pending, failed: page.failed, reviewing, manga: manga.items.length, auto: settings.autoSites[host] === true});
        return;
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    // Presence only. Do not add these fields to SETTING_KEYS or copy values.
    const providerChanged = ['cloudTranslation','openrouterKey','nvidiaKey','draftTranslationEngine']
      .some(name => Object.hasOwn(changes, name));
    if (!providerChanged && !SETTING_KEYS.some(name => changes[name])) return;
    const values = {};
    for (const name of SETTING_KEYS) if (changes[name]) values[name] = changes[name].newValue;
    if (initialChanges) {
      if (providerChanged || changes.translationEnabled || changes.extensionEnabled) {
        ++epoch;
        autoOnLoad = false;
      }
      Object.assign(initialChanges, values);
      return;
    }
    const profileChanged = providerChanged || changes.writingQuality || changes.writingStyle || changes.speechMode;
    const targetChanged = changes.languageSettings && changes.languageSettings.newValue?.readTarget !== changes.languageSettings.oldValue?.readTarget;
    applySettings(values);
    if (changes.readerReview && !settings.review) { looks.clear(); unread.clear(); }
    const powerChanged = changes.extensionEnabled || changes.translationEnabled;
    // While a settings restart waits for lanes, the reader is temporarily
    // inactive. Only a newer language or glossary edit can carry it forward.
    const pending = page.settingsRestart;
    const continuing = pending && pending.epoch === epoch && pending.intent === pageIntent &&
      pending.route === location.href && !profileChanged && !powerChanged;
    if (powerChanged && !extensionOn) {
      stopPage();
      ui?.host?.remove();
      for (const job of queue.splice(0)) job.reject(new Error('cancelled'));
    }
    if (profileChanged || targetChanged || changes.readerGlossary || powerChanged) {
      if (profileChanged) lanes = 0;
      invalidateTranslations();
    }
    if (changes.readerAutoSites && settings.autoSites[host] && page.active) {
      page.manual = false;
      resetGaps();
    }
    if (!providerChanged && changes.extensionEnabled && !changes.translationEnabled && extensionOn && settings.autoSites[host] && !page.active && (top || document.body?.innerText?.length > 200)) startPage();
    if (changes.readerSubtitles || targetChanged || changes.readerGlossary || powerChanged || profileChanged) {
      applySubtitleSettings(providerChanged || Boolean(changes.speechMode));
    }
    if (profileChanged && page.active) stopPage();
    if ((targetChanged || changes.readerGlossary) && (page.active || continuing)) {
      if (page.active) stopPage();
      const restart = page.settingsRestart = {epoch, intent: pageIntent, route: location.href};
      startPage().finally(() => { if (page.settingsRestart === restart) page.settingsRestart = null; });
    }
  });
  ready.then(() => {
    applySubtitleSettings();
    if (autoOnLoad && extensionOn && settings.autoSites[host] && (top || document.body?.innerText?.length > 200)) startPage();
  });
  // The shared chat adapter can recognize our BR wrappers without trusting
  // a page-supplied attribute or getting write access to the ownership set.
  const isSegment = element => splitSegments.has(element);
  globalThis.__vocalumeReaderInternals = {collectBlocks, currentSubtitle, translate, settings, page, isSegment};
})();
