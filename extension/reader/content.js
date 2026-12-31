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
  const settings = {target: 'zh', glossary: [], selectionButton: true, subtitles: {enabled: false, mode: 'bilingual'}, autoSites: {}, pageMode: 'bilingual'};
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
    if ('readerPageMode' in saved) settings.pageMode = saved.readerPageMode === 'replace' ? 'replace' : 'bilingual';
  }
  let masterOn = true, translateOn = true, extensionOn = false;
  const SETTING_KEYS = ['extensionEnabled', 'translationEnabled', 'languageSettings', 'readerGlossary', 'readerSelectionButton', 'readerSubtitles', 'readerAutoSites', 'readerPageMode', 'writingQuality', 'writingStyle', 'speechMode'];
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
  function takeLines(first, start = 0) {
    if (!first.pack || !(page.lead || paragraphStarted(first.owner)) || jumped || urgent.length || !queue[start]?.pack) return null;
    const width = first.owner.matches('p')
      ? Math.max(2, Math.min(4, Math.ceil((1 + queue.filter(job => job.pack).length) / 4))) : 8;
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
      if (!lineCurrent(job)) return null;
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
      T.articleHeading(first.owner, page.blocks, direction, run) === heading ? heading : '';
    return {jobs, text: plan.text, reference};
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
    const {jobs, text, reference} = batch;
    const {direction, run} = jobs[0].pack;
    let results;
    try {
      // Dedicated local-only route, no generic reader/cloud fallback.
      const reply = await chrome.runtime.sendMessage({type: 'reader-local-lines', pageRun: run, text, direction, ...(reference && {pageHeading: reference})});
      if (reply?.ok) results = T.acceptLines(reply.text, jobs.map(job => job.pack.text));
    } catch (error) {
      if (/context invalidated/iu.test(error?.message || '')) contextLost = true;
    }
    const retry = [];
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      if (!lineCurrent(job)) job.reject(new Error('cancelled'));
      else if (results) job.resolve(results[i]);
      else {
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
  const schedule = (run, priority = false, owner, size = 120, wide = false, pack, key, selection = false) => new Promise((resolve, reject) => {
    const job = {run, resolve, reject, owner, wide, pack, key, selection, cost: Math.min(1, Math.max(.2, size / 120)), initial: owner && page.blocks.get(owner)?.initial};
    (priority ? urgent : queue).push(job);
    if (pack && !priority && !page.lead && followsParagraph(owner)) {
      if (gathering) return;
      gathering = true;
      setTimeout(() => { gathering = false; pump(); }, 0);
      return;
    }
    pump();
  });
  async function request(text, direction, priority, local, glossary, onPreview, prose, pageRun, pageHeading) {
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
    const previewId = onPreview ? ++nextPreview : undefined;
    if (onPreview) previews.set(previewId, onPreview);
    try {
      const response = await T.requestTranslation(chrome.runtime, {text, direction, priority, local, ...(pageRun && {pageRun}), ...(pageRun && pageHeading && {pageHeading}), ...(prose && {prose}), ...(previewId && {previewId}), glossary: T.matchingTerms(text, glossary)});
      if (!response?.ok) throw new Error(response?.error || 'failed');
      return String(response.text || '').trim();
    } catch (error) {
      if (/context invalidated/iu.test(error?.message || '')) contextLost = true;
      throw error;
    } finally { previews.delete(previewId); }
  }
  /** Translates one block of text into the reading language. Resolves '' when nothing to do. */
  function translate(text, {priority = false, local = false, lang = pageLang(), plain = text, onPreview, owner} = {}) {
    const source = String(text || '').trim();
    const direction = T.directionFor(plain, settings.target, lang);
    if (!direction || !T.isTranslatable(plain)) return Promise.resolve('');
    // A same-document navigation can reuse sender.documentId. Keep the
    // address private to this page. Only its numeric generation is sent.
    if (owner && page.route !== location.href) {
      page.route = location.href;
      page.earlyLabels = 0; page.entryY = scrollY;
      page.run = (page.run || 0) + 1;
      page.lead = false;
      page.coldLead = null;
      memo.clear();
    }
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
    const context = user.length || !direction.endsWith('-zh') ? '' : termContext();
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
    const heading = settings.desktop && extensionOn && !priority && page.mode === 'bilingual' &&
      (direction === 'en-zh' || direction === 'ja-zh') && owner?.matches(':is(main > article,body > article,main > article > section,body > article > section) > p') &&
      !settings.glossary.length && !glossary.length && !prose && (source.length >= (direction === 'ja-zh' ? 12 : 60) ||
        (direction === 'en-zh' && source.length >= 28 &&
         /\b(?:their|his|her|its|that|those|this|these|them|then|ones|others|the same|instead|another|former|latter|he|she|they|it|too|either)\b/iu.test(source))) &&
      source.length <= (direction === 'ja-zh' ? 230 : 420) && !source.includes('<i') &&
      !owner.closest('aside,nav,footer,figure,blockquote,[aria-live],[contenteditable],[role="feed"],[role="log"],[class*="chat" i],[class*="comment" i],[itemprop="comment"]')
        ? T.articleHeading(owner, page.blocks, direction, run) : '';
    // A current, standalone label may use a separate decoder sequence.
    // It provides no context and cannot join live, form or selection work.
    const label = !priority && !local && !prose && !heading && settings.desktop &&
      ['en-zh','ja-zh'].includes(direction) && !settings.glossary.length && !glossary.length &&
      page.mode === 'bilingual' && source.length >= 10 && source.length <= 230 &&
      owner?.matches('article > blockquote, article > figure > figcaption, aside > :is(h2,h3,h4), aside > :is(ol,ul) > li, body > footer > p, main > :is(p,h1,h2,h3)') &&
      owner.childNodes.length === 1 && owner.firstChild.nodeType === 3 &&
      !owner.closest('[role],[aria-live],form,[contenteditable],[data-private],[data-sensitive],nav,[class*="chat" i],[class*="comment" i],[id*="chat" i],[id*="comment" i],[itemprop="comment"]');
    const pack = owner && !priority && !local && !prose && !glossary.length && !settings.glossary.length
      ? lineRequest(owner, source, direction, generation, run, heading) : undefined;
    if (hinted && !lineOwners.has(owner)) lineOwners.set(owner, ++lastLineOwner);
    const key = JSON.stringify([direction, local, source, glossary, prose, heading,
      ...(pack ? [run, pack.id] : hinted ? [run, lineOwners.get(owner)] : [])]);
    if (!memo.has(key)) {
      let lostHint = false;
      const article = owner && !priority && !local && !glossary.length && !settings.glossary.length &&
        settings.desktop && page.mode === 'bilingual' && ['en-zh','ja-zh'].includes(direction) &&
        owner.matches('article > p, article > section > p') && !prose && !source.includes('<i');
      const parts = article ? T.articlePieces(source, direction) : owner || priority ? T.readerParts(source, owner && /^(?:en|fr|es|it|pt|de)-/u.test(direction) ? 420 : 230) : T.splitLongText(source, 1500);
      const block = owner && !priority && !local && page.mode === 'bilingual' && page.blocks.get(owner);
      const task = Promise.all(parts.map((part, index) => schedule(opener => {
        if (generation !== epoch || !extensionOn || (block?.retryEpoch != null && document.visibilityState !== 'visible') ||
            (!priority && owner && (page.run !== run || location.href !== page.route))) {
          return Promise.reject(new Error('cancelled'));
        }
        if (owner?.isConnected === false || (!priority && owner && ((block && page.blocks.get(owner) !== block) ||
            !automaticPageAllowed(owner, source) || (page.mode === 'bilingual' && blockSource(owner) !== source)))) {
          // Only a single, unsent request may pass to another copy. A provider
          // cancellation or a partially sent paragraph must never be replayed.
          const error = new Error('cancelled');
          if (block && !pack && parts.length === 1) error.lostOwner = block;
          return Promise.reject(error);
        }
        // The engine and native port can avoid emitting every partial token
        // for offscreen prefetch. The final answer always comes through.
        const rect = owner?.getBoundingClientRect();
        const preview = !index && onPreview && (!rect || rect.top < innerHeight && rect.bottom > 0);
        // Check the same snapshot again after queueing (including visibility and navigation).
        // Queue following paragraphs without waiting for the first DOM repaint.
        // The visible lead starts immediately, without waiting for a pairing partner.
        // A decoder slot never grants permission to send any reference text.
        const follower = page.lead || (settings.desktop && page.mode === 'bilingual' &&
          followsParagraph(owner) && (direction === 'en-zh' || direction === 'ja-zh'));
        const excerpt = follower && page.run === run && location.href === page.route && page.blocks.size >= 8 &&
          heading && settings.desktop && !settings.glossary.length && parts.length === 1 &&
          T.articleHeading(owner, page.blocks, direction, run) === heading ? heading : '';
        if (local === 'recover-lead') {
          if (!page.active || !settings.desktop || settings.glossary.length || settings.target !== 'zh' ||
              page.mode !== 'bilingual' || page.blocks.get(owner)?.run !== run || parts.length !== 1 ||
              !T.eligibleLead(owner, page.blocks, run, direction)) throw new Error('cancelled');
          return request(part, direction, false, local, glossary, undefined, prose, run);
        }
        if (hinted && termContext() !== context) lostHint = true;
        return request(part, direction, priority, local, lostHint ? user : glossary, preview ? value => {
          if (generation === epoch && extensionOn) onPreview(value);
        } : undefined, prose,
          !priority && (follower || opener) && page.run === run && location.href === page.route && page.blocks.size >= 8 &&
          ((label && parts.length === 1 && !excerpt && !settings.glossary.length && settings.desktop && owner.childNodes.length === 1) ||
          (((owner?.matches('p') && (part.length >= 60 ||
           (settings.desktop && direction === 'en-zh' && !settings.glossary.length && !glossary.length &&
            part.length >= 10 && owner.matches('article > p, article > section > p') &&
            !owner.querySelector('input,button,textarea,a,[contenteditable]')) ||
           (direction === 'ja-zh' && !glossary.length && (part.length >= 24 || (part.length >= 12 && settings.desktop && !settings.glossary.length && owner.matches(':is(main > article,body > article,main > article > section,body > article > section) > p') && !owner.querySelector('a,button,input,textarea')))))) ||
           (settings.desktop && ['ja-zh', 'en-zh'].includes(direction) && !settings.glossary.length && !glossary.length &&
            part.length >= 10 && part.length <= 230 && owner?.matches(':is(article,article > section) > :is(h1,h2,h3)') && !owner.querySelector('a,button,input,textarea'))) &&
          !owner.closest('[role="log"],[role="feed"],[aria-live],[contenteditable],aside,nav,footer,blockquote,[class*="chat" i],[class*="comment" i],[itemprop="comment"]'))) ? run : undefined, excerpt);
      }, priority, owner, part.length,
        (label && parts.length === 1) ||
        !priority && ['en-zh', 'ja-zh'].includes(direction) && settings.desktop && page.mode === 'bilingual' &&
        owner?.matches(':is(article,article > section) > :is(p,h1,h2,h3)') && parts.length === 1 &&
        !owner.querySelector('input,button,textarea,a,[contenteditable]') && !prose &&
        !owner.closest('[role],[aria-live],[contenteditable],form,aside,nav,footer,blockquote,[class*="chat" i],[class*="comment" i],[itemprop="comment"]') &&
        part.length >= 10 && part.length <= 420 && !glossary.length && !settings.glossary.length, parts.length === 1 ? pack : undefined, key, priority && local === true)))
        .then(results => article ? T.joinArticle(results) : results.join(/-(?:zh|ja)$/u.test(direction) ? '' : ' ').trim());
      task.catch(() => { if (memo.get(key) === task) memo.delete(key); });
      if (hinted) task.then(() => {
        if (lostHint && memo.get(key) === task) memo.delete(key);
      }, () => {});
      memo.set(key, task);
      if (memo.size > 3000) memo.delete(memo.keys().next().value);
    } else if (owner && !priority) {
      const waiting = queue.filter(job => job.key === key && job.owner !== owner);
      for (const job of waiting) {
        (job.shared ||= []).push(owner);
        job.initial ||= page.blocks.get(owner)?.initial;
      }
      if (waiting.length) reorderPending();
    }
    // Apply only after the engine has validated every part. Keep the memo
    // and interactive/selection requests independent of the display style.
    const task = memo.get(key);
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
      return T.fluentProse(value, source, direction, report);
    });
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
    const close = button('×', () => { if (owner === 'page') page.dismissed = true; pill.hidden = true; if (owner === 'manga') clearManga(); });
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
      group.push({node, start, end, original: node.nodeValue, keep, text: keep || parent.closest('rt,rp') ? '' : node.nodeValue.slice(start, end)});
    };
    if (root.nodeType === 3) add(root);
    else {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === 1) { if (node.tagName === 'BR') group = null; } else if (!range || range.intersectsNode(node)) add(node);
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
      if (tags[tags.length - 1]?.element !== child) { tags.push({element: child, slots: [], keep: child.matches(KEPT)}); gaps.push([]); }
      tags[tags.length - 1].slots.push(slot);
    }
    const textOf = list => list.map(slot => slot.text).join('');
    const tagText = tag => tag.keep ? 'X' : textOf(tag.slots);
    const pre = /^(?:pre|break)/u.test(getComputedStyle(base).whiteSpace);
    const tidy = text => (pre ? text : text.replace(/\s+/gu, ' ')).trim();
    const source = tidy(gaps.map((gap, index) => textOf(gap) + (tags[index] ? `<i${index + 1}>${tagText(tags[index])}</i${index + 1}>` : '')).join(''));
    return {slots, base, gaps, tags, source, plain: T.stripTags(source)};
  }
  /** Puts `elements` (siblings) into a new order without disturbing anything between them. */
  function arrange(elements, order) {
    if (elements.every((element, index) => element === order[index])) return;
    const marks = elements.map(element => { const mark = document.createComment(''); element.before(mark); return mark; });
    order.forEach((element, index) => marks[index].replaceWith(element));
  }
  function writeSlots(slots, text) {
    const target = slots.reduce((best, slot) => (slot.text.trim().length > (best?.text.trim().length ?? -1) && slot.text ? slot : best), null) || slots[0];
    for (const slot of slots) slot.node.nodeValue = slot.written = slot.original.slice(0, slot.start) + (slot === target ? text : '') + slot.original.slice(slot.end);
    if (target) target.length = text.length;
  }
  function applySwap(layout, translated) {
    const {slots, base, gaps, tags} = layout;
    // The site may have redrawn this text while it was being translated; leave it alone then.
    if (slots.some(slot => !slot.node.isConnected || slot.node.nodeValue !== slot.original) || tags.some(tag => tag.element.parentNode !== base)) return null;
    let parsed = T.parseTagged(translated, tags.length);
    const elements = tags.map(tag => tag.element);
    const order = parsed?.tags.map(tag => elements[tag.id - 1]);
    // An element that is only partly selected cannot move: its other half would move too.
    const moved = order?.some((element, index) => element !== elements[index]);
    if (moved && slots.some(slot => slot.start > 0 || slot.end < slot.original.length)) parsed = null;
    if (!parsed && tags.some(tag => tag.keep)) return null;
    const swap = {slots: gaps.concat(tags.map(tag => tag.slots)).flat(), elements, order: parsed ? order : elements, created: [], translated: T.stripTags(translated)};
    const first = slots.find(slot => slot.text.trim()), last = slots.findLast(slot => slot.text.trim());
    const lead = /^\s*/u.exec(first.text)[0], trail = /\s*$/u.exec(last.text)[0];
    if (parsed) {
      parsed.gaps[0] = lead + parsed.gaps[0].trimStart();
      parsed.gaps[tags.length] = parsed.gaps[tags.length].trimEnd() + trail;
      arrange(elements, order);
      gaps.forEach((gap, index) => {
        const text = parsed.gaps[index];
        if (gap.length) { writeSlots(gap, text); return; }
        if (!text) return;
        const node = document.createTextNode(text);
        if (order[index]) order[index].before(node); else order[index - 1].after(node);
        swap.created.push(node);
      });
      for (const {id, text} of parsed.tags) {
        const tag = tags[id - 1];
        if (tag.keep) for (const slot of tag.slots) slot.written = slot.original;
        else writeSlots(tag.slots, text.trim());
      }
    } else writeSlots(swap.slots, lead + swap.translated.trim() + trail);
    return swap;
  }
  const swapAlive = swap => swap.slots.every(slot => slot.node.isConnected && slot.node.nodeValue === slot.written);
  function restoreSwap(swap) {
    for (const node of swap.created) node.remove();
    // Move elements back only while they still stand in the order this swap gave them.
    const parent = swap.elements[0]?.parentNode;
    const untouched = parent && swap.order.every((element, index, all) => element.parentNode === parent &&
      (!index || all[index - 1].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));
    if (untouched) arrange(swap.order, swap.elements);
    for (const slot of swap.slots) if (!slot.keep && slot.node.nodeValue === slot.written) slot.node.nodeValue = slot.original;
  }
  /** Translates one group and replaces it. Resolves null when it needs no translation. */
  async function swapGroup(slots, options) {
    const layout = layoutGroup(slots);
    const lang = layout.base.closest('[lang]')?.lang || pageLang();
    const config = {...options, lang, plain: layout.plain};
    let translated;
    // An unbalanced response must never empty or repurpose an interactive link.
    // Preserve each boundary and translate its text in place on a failed alignment.
    if (layout.tags.length) {
      const aligned = layout.source.length <= 230
        ? await translate(layout.source, config).catch(error => {
          if (error.message === 'TRANSLATION_DISABLED' || options.cancelled?.()) throw error;
          return '';
        }) : '';
      const parsed = T.parseTagged(aligned, layout.tags.length);
      if (parsed && parsed.tags.every((tag, index) => layout.tags[tag.id - 1].keep
        ? tag.id === index + 1 && tag.text.trim() === 'X' : tag.text.trim())) translated = aligned;
      else {
        const fragment = async slots => {
          const original = slots.map(slot => slot.text).join('');
          if (!original.trim() || options.cancelled?.()) return original;
          const value = await translate(original, {...options, lang});
          return value ? original.replace(original.trim(), () => value) : original;
        };
        const gaps = await Promise.all(layout.gaps.map(fragment));
        const tags = await Promise.all(layout.tags.map(tag => tag.keep ? '' : fragment(tag.slots)));
        translated = gaps.map((gap,i) => gap + (i < tags.length ? `<i${i+1}>${tags[i]}</i${i+1}>` : '')).join('');
      }
    } else translated = await translate(layout.source, config);
    if (!translated || translated === layout.source || options.cancelled?.()) return null;
    return applySwap(layout, translated);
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
  /** Splits very long <br>-separated text (common on novel sites) into translatable spans. */
  function splitBreaks(element) {
    const segments = [];
    let run = [];
    const flush = () => {
      if (run.some(node => (node.textContent || '').trim())) {
        const span = document.createElement('span');
        span.setAttribute('data-vlr-seg', '');
        run[0].before(span);
        span.append(...run);
        segments.push(span);
      }
      run = [];
    };
    for (const node of [...element.childNodes]) {
      if (node.nodeType === 1 && (node.tagName === 'BR' || isBlockish(node))) flush();
      else run.push(node);
    }
    flush();
    return segments;
  }

  const page = {active: false, mode: 'bilingual', blocks: new Map(), done: 0, failed: 0, pending: 0, skipped: 0, scanned: false, startedAt: 0, error: '', slowTimer: 0, observer: null, mutations: null, scanTimer: 0};
  // Apply to automatic page requests only. Do not inspect the contents of controls.
  const restrictedBlock = '[hidden],[inert],[aria-hidden="true" i],[data-private],[data-personal],[data-sensitive],[data-secret],[data-nosnippet],[data-no-translate],[contenteditable]:not([contenteditable="false"]),input,textarea,select,[role="textbox"]';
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

  function automaticPageAllowed(node, text) {
    if (!node?.isConnected || node.closest(restrictedBlock) || privateText(text)) return false;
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
      if (el.matches(restrictedBlock)) return false;
      if (el.firstChild && !readable(el)) return false;
    }
    return true;
  }
  function collectBlocks(root = document.body) {
    if (!root) return [];
    const found = [];
    const claimed = new WeakSet();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode: element => element.matches(SKIP_SELECTOR) || element.closest?.('[aria-hidden="true"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    for (let element = walker.currentNode; element; element = walker.nextNode()) {
      if (element.nodeType !== 1 || element === root && root === document.body) continue;
      if (element.closest('[data-vlr-block]') || element.closest('[contenteditable]:not([contenteditable="false"])')) continue;
      if (claimed.has(element.parentElement)) { claimed.add(element); continue; }
      if (!element.firstChild) continue;
      if (element.hasAttribute('data-vlr-seg')) { found.push(element); continue; }
      const inlineGroup = element.matches('a,span,[role="heading"],[role="listitem"]') &&
        !element.closest('button,pre,code,ruby') && !element.querySelector('p,div,section,li');
      if (BLOCK_TAGS.has(element.tagName) || CONTAINER_TAGS.has(element.tagName) || inlineGroup) {
        if (!hasBlockChild(element)) {
          // Keep separate controls apart in navigation and flex/grid rows.
          if (!directText(element) && element.children.length &&
              (element.matches('nav,header,footer') || /flex|grid/u.test(getComputedStyle(element).display))) continue;
          found.push(element); claimed.add(element); continue;
        }
        if (directText(element) && element.querySelector(':scope > br')) {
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
      const rect = element.getBoundingClientRect();
      const initial = !page.scanned && rect.top < innerHeight && rect.bottom > 0;
      page.blocks.set(element, {state: 'waiting', source: '', initial});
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
  const blockSource = element => T.elementText(element, /^(?:pre|break)/u.test(getComputedStyle(element).whiteSpace));
  function renderBlock(element, text) {
    let output = element.querySelector(':scope > .vlr-tr');
    if (!output) {
      output = document.createElement('span');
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
    const plainTitle = element.matches('article > h1,article > section > h1') &&
      element.firstChild?.nodeType === 3 && element.childNodes.length === 2 && output === element.lastChild;
    const short = text.length <= 30 && (page.blocks.get(element)?.source.length ?? Infinity) <= (plainTitle ? 80 : 32);
    output.toggleAttribute('data-vlr-label', short && !element.hasAttribute('data-vlr-wrap') &&
      (element.matches('header a,nav a,aside p,h1,h2,h3,th,td,[role="heading"],[role="log"] > div') ||
        // Only isolated captions, cards and comments can share a line.
        // The existing inline-block wraps naturally at the separator.
        element.matches('figcaption,article > p:only-child,.card > p:only-of-type,.cards article > p:only-of-type,[itemprop="comment"] > p:only-child,[role="feed"] article > p:only-of-type') &&
        !element.querySelector(':scope > :not([data-vlr])')) &&
      !element.querySelector('br,input,button,[contenteditable],a,[role="button"]'));
    output.lang = settings.target === 'zh' ? 'zh-Hant' : settings.target;
    if (output.hasAttribute('data-vlr-label')) {
      const phrase = document.createElement('span');
      phrase.setAttribute('data-vlr-phrase', '');
      phrase.textContent = text;
      output.replaceChildren(phrase);
    } else output.textContent = text;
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
  // A background intersection need not fire again when the tab is shown.
  // Only reobserve copies that entered the reading range while hidden.
  const hiddenCopies = new Set();
  function resumeCopies() {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', resumeCopies);
    for (const element of hiddenCopies) page.observer.observe(element);
    hiddenCopies.clear();
  }
  function staleCopy(entry) {
    return entry.retryEpoch != null && (entry.retryEpoch !== epoch || !extensionOn || contextLost ||
      page.mode !== 'bilingual' || page.run !== entry.run || location.href !== page.route);
  }
  async function translateBlock(element, recovering = false) {
    const entry = page.blocks.get(element);
    if (!entry || !page.active || entry.state === 'busy' || entry.state === 'failed') return;
    if (entry.swaps?.length && entry.swaps.every(swapAlive)) return;
    const retry = entry.retryEpoch != null;
    if (staleCopy(entry)) return;
    if (retry && entry.state === 'waiting' && document.visibilityState !== 'visible') {
      page.observer.unobserve(element);
      hiddenCopies.add(element);
      document.addEventListener('visibilitychange', resumeCopies);
      return;
    }
    const source = blockSource(element);
    if (retry && entry.source !== source) return;
    if (entry.state === 'done' && entry.source === source) return;
    if (!automaticPageAllowed(element, source)) {
      detachBlock(element, entry);
      return;
    }
    entry.state = 'busy'; entry.source = source; entry.run = page.run; page.pending++;
    throttledPill();
    try {
      if (page.mode === 'replace') {
        const cancelled = () => page.blocks.get(element) !== entry || page.mode !== 'replace';
        const swaps = await Promise.allSettled(textGroups(element).map(slots => swapGroup(slots, {cancelled, owner: element})));
        const applied = swaps.map(result => result.value).filter(Boolean);
        const failed = swaps.find(result => result.status === 'rejected');
        if (cancelled() || failed) {
          applied.forEach(restoreSwap);
          if (failed) throw failed.reason;
          return;
        }
        if (entry.changed && (!applied.length || !applied.every(swapAlive))) {
          applied.forEach(restoreSwap);
          detachBlock(element, entry);
          scanPage();
          return;
        }
        entry.swaps = applied;
        entry.rendered = blockSource(element);
      } else {
        const current = () => page.blocks.get(element) === entry && page.mode !== 'replace' && !staleCopy(entry) &&
          element.isConnected && blockSource(element) === source;
        const translated = await translate(source, {owner: element, local: recovering === true ? 'recover-lead' : false, lang: element.closest('[lang]')?.lang || pageLang(), onPreview: value => {
          if (current()) renderBlock(element, value + '…');
        }});
        if (page.blocks.get(element) !== entry || page.mode === 'replace') return;
        if (!current()) {
          element.querySelector(':scope > .vlr-tr')?.remove();
          entry.state = 'waiting';
          if (element.isConnected) void translateBlock(element);
          return;
        }
        if (translated && translated !== source) renderBlock(element, translated);
        else { element.querySelector(':scope > .vlr-tr')?.remove(); page.skipped++; }
      }
      entry.state = 'done'; page.done++;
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
      if (page.blocks.get(element) === entry) {
        element.querySelector(':scope > .vlr-tr')?.remove();
        if (error?.lostOwner && error.lostOwner !== entry && !retry && !recovering &&
            page.active && extensionOn && !contextLost && page.mode === 'bilingual' &&
            entry.run === page.run && location.href === page.route && element.isConnected) {
          // The copy may already have returned while its shared job was busy.
          // Ask for one fresh intersection, even if the margin never changed.
          entry.retryEpoch = epoch;
          entry.state = 'waiting';
          page.observer.unobserve(element);
          page.observer.observe(element);
          return;
        }
        entry.state = 'failed'; page.failed++; page.error = String(error?.message || error || '');
        if (page.coldLead?.entry === entry) {
          if (/^translate timed out$/iu.test(page.error)) {
            page.coldLead.timedOut = true;
            recoverVisibleLead();
          } else page.coldLead = null;
        }
      }
    } finally {
      if (page.blocks.get(element) === entry) { page.pending--; throttledPill(); }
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
    page.failed = 0; page.error = '';
    for (const [element, entry] of page.blocks) if (entry.state === 'failed') { entry.state = 'waiting'; translateBlock(element); }
  }
  function setPageMode(mode) {
    const previous = page.mode;
    page.mode = mode === 'replace' ? 'replace' : 'bilingual';
    if (previous !== page.mode && page.blocks.size) {
      // Start again from the original text; finished translations come from the cache.
      clearPage();
      scanPage();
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
  async function startPage(mode) {
    await ready;
    if (!extensionOn) return;
    if (page.active) { if (mode) setPageMode(mode); return; }
    restoreSelections();
    page.earlyLabels = 0; page.entryY = scrollY;
    page.run = (page.run || 0) + 1; page.route = location.href; page.lead = false; page.coldLead = null;
    page.active = true; page.done = 0; page.failed = 0; page.pending = 0; page.skipped = 0; page.error = '';
    page.atEnd = false; page.dismissed = false; burst = 0; jumped = false; lastScrollTop = scrollY; page.scanned = false; page.startedAt = Date.now();
    // Redraw once the engine has had time to answer, so a slow start says so.
    clearTimeout(page.slowTimer);
    page.slowTimer = setTimeout(throttledPill, T.SLOW_ENGINE_MS + 100);
    setPageMode(mode || settings.pageMode);
    document.documentElement.classList.add('vlr-on');
    page.observer = new IntersectionObserver(entries => {

      const visible = entries.filter(e => e.isIntersecting).map(e => e.target);
      const ranks = new Map(visible.map(el => [el, readingRank(el)]));
      for (const el of visible.sort((a,b) => ranks.get(a)-ranks.get(b))) void translateBlock(el);
      reorderPending();
    }, {rootMargin: '800px 0px 1200px 0px'});
    page.mutations = new MutationObserver(updateBlocks);
    page.mutations.observe(document.body, {childList: true, characterData: true, subtree: true});
    addEventListener('scroll', onPageScroll, {capture: true, passive: true});
    scanPage();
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
          if (page.coldLead?.source.length >= 150 && openingPair(el)) void translateBlock(el.previousElementSibling);
          void translateBlock(el);
        }
        break;
      }
    }
  }
  function readingRank(element) {
    if (!element?.isConnected) return Infinity;
    const r = element.getBoundingClientRect();
    const distance = Math.max(0, -r.bottom, r.top - innerHeight);
    const peripheral = element.closest('nav,aside,footer,[role="navigation"]') || element.closest('body > header') && !element.matches('h1,h2');
    const prose = element.matches('p,blockquote,[role="paragraph"]') && !peripheral;
    return (distance ? 10 + distance / innerHeight : 0) + (peripheral ? 3 : prose ? 0 : 1);
  }
  function reorderPending() {
    const ranks = new Map();
    const atEnd = scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 3;
    if (Math.abs(scrollY - lastScrollTop) > innerHeight) jumped = true;
    lastScrollTop = scrollY;
    page.atEnd = atEnd;
    for (const job of queue) {
      const {owner} = job;
      if (!ranks.has(owner)) {
        let rank = readingRank(owner);
        // A jump to the end reveals an entire set of list items at once.
        // Keep the newly exposed edge ahead of older prefetches.
        if (atEnd && rank < 10) rank -= owner.getBoundingClientRect().bottom / innerHeight;
        ranks.set(owner, rank);
      }
      const rank = Math.min(ranks.get(owner), ...(job.shared || []).map(readingRank));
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
      job.rank = job.initial && Number.isFinite(rank)
        ? -10 + (displaced ? 0 : rank < 10 ? rank : 4) : rank;
    }
    queue.sort((a,b) => a.rank - b.rank);
  }
  let scrollFrame = 0;
  function onPageScroll() {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (page.active) reorderPending();
    });
  }
  function detachBlock(element, entry) {
    if (page.coldLead?.entry === entry) page.coldLead = null;
    if (hiddenCopies.delete(element) && !hiddenCopies.size) document.removeEventListener('visibilitychange', resumeCopies);
    page.observer?.unobserve(element);
    page.blocks.delete(element);
    if (entry.state === 'busy') page.pending--;
    if (entry.state === 'done') page.done--;
    if (entry.state === 'failed') page.failed--;
    element.removeAttribute('data-vlr-block');
    element.removeAttribute('data-vlr-expand');
    element.removeAttribute('data-vlr-wrap');
    entry.swaps?.forEach(restoreSwap);
    element.querySelector(':scope > .vlr-tr[data-vlr]')?.remove();
  }
  function updateBlocks(records) {
    if (!page.active) return;
    let scan = false;
    const dirty = new Set();
    for (const record of records) {
      const parent = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (!parent || parent.closest('[data-vlr],vocalume-reader-ui,.jtl-social-translation')) continue;
      if (record.type === 'childList' && [...record.addedNodes,...record.removedNodes].every(n => n.nodeType === 1 && n.hasAttribute('data-vlr'))) continue;
      const owner = parent.closest('[data-vlr-block]');
      if (owner) dirty.add(owner);
      else scan = true;
      for (const node of record.removedNodes) {
        if (node.nodeType !== 1 || node.isConnected) continue;
        if (page.blocks.has(node)) dirty.add(node);
        for (const el of node.querySelectorAll('[data-vlr-block]')) dirty.add(el);
      }
    }
    for (const el of dirty) {
      const entry = page.blocks.get(el);
      if (!entry || (entry.state === 'waiting' && entry.retryEpoch == null)) {
        if (entry && !el.isConnected) detachBlock(el,entry);
        continue;
      }
      if (el.isConnected && blockSource(el) === (entry.rendered ?? entry.source) &&
          (!entry.swaps || entry.swaps.every(swapAlive))) continue;
      if (entry.state === 'busy' && page.mode === 'replace' && el.isConnected) {
        // A write we own and an SPA edit can arrive in the same microtask.
        // Recheck once all slots have either been written or invalidated.
        entry.changed = true;
        continue;
      }
      detachBlock(el,entry);
      scan = true;
    }
    if (scan && !page.scanTimer) page.scanTimer = setTimeout(() => { page.scanTimer = 0; scanPage(); }, 75);
  }
  function clearPage() {
    for (const job of queue.splice(0)) job.reject(new Error('cancelled'));
    for (const [element, entry] of page.blocks) detachBlock(element, entry);
    for (const span of document.querySelectorAll('[data-vlr-seg]')) span.replaceWith(...span.childNodes);
    page.blocks.clear();
    page.coldLead = null;
    page.done = 0; page.failed = 0; page.pending = 0; page.skipped = 0; page.error = '';

  }
  function stopPage(user = false) {
    restoreSelections();
    if (!page.active) return;
    page.active = false;
    removeEventListener('scroll', onPageScroll, true);
    page.observer?.disconnect(); page.mutations?.disconnect(); clearTimeout(page.scanTimer); page.scanTimer = 0; clearTimeout(page.slowTimer);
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
    const below = height - rect.bottom - 20, above = rect.top - 20;
    const available = Math.max(below, above);
    const limit = Math.max(52, Math.min(height / 2, available));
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
    const owner = bubble;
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
        if (owner === bubble && owner.isConnected) body.textContent = value + '…';
      }});
      if (owner !== bubble || !bubble?.isConnected) return;
      copy.disabled = !translated;
      body.textContent = translated || t('已經是目標語言。');
      place();
    } catch (_error) {
      body.textContent = t(_error.message?.includes('TRANSLATION_DISABLED') ? '請在 VocaLume 桌面 App 開啟翻譯。' : '翻譯失敗，請再試一次。');
    }
  }
  const swaps = new Set();
  function swapAt(x, y) {
    for (const swap of swaps) {
      if (!swapAlive(swap)) { swaps.delete(swap); continue; }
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
  let selectionGeneration = 0;
  function undoSwap(swap) { if (swaps.delete(swap)) restoreSwap(swap); }
  function restoreSelections() {
    selectionGeneration++;
    for (const swap of swaps) undoSwap(swap);
    selectionAnchor = null;
    removeSelectionUi(); closeBubble(); hidePill('selection');
  }
  async function replaceSelection(groups) {
    selectionAnchor = groups[0][0].node.parentElement;
    getSelection().removeAllRanges();
    showPill('selection', () => [message(t('翻譯中…'))]);
    const generation = epoch, selection = selectionGeneration;
    const cancelled = () => generation !== epoch || selection !== selectionGeneration || !extensionOn;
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
    const done = results.map(result => result.value).filter(swap => swaps.has(swap));
    if (cancelled()) return;
    if (!done.length) {
      const failed = results.some(result => result.status === 'rejected');
      showPill('selection', () => [message(results.some(r => r.reason?.message?.includes('TRANSLATION_DISABLED')) ? t('請在 VocaLume 桌面 App 開啟翻譯。') : failed ? t('翻譯失敗，請再試一次。') : t('已經是目標語言。'))]);
      return;
    }
    showPill('selection', () => {
      const copy = button(t('複製譯文'), async () => {
        await navigator.clipboard.writeText(done.map(swap => swap.translated).join('\n')).catch(() => {});
        copy.textContent = t('已複製');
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
    const range = selectedText() && getSelection().getRangeAt(0);
    const groups = range ? textGroups(range.commonAncestorContainer, range) : [];
    const value = text || selectedText();
    if (!value) return false;
    removeSelectionUi();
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
    setTimeout(() => {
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
      fab.addEventListener('click', () => translateSelection(text));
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
    frame.src = chrome.runtime.getURL('reader/ocr.html');
    manga.frame = frame;
    manga.framePromise = new Promise((resolve, reject) => {
      frame.addEventListener('load', () => {
        const channel = new MessageChannel();
        channel.port1.onmessage = event => manga.requests.get(event.data?.id)?.(event.data);
        frame.contentWindow.postMessage({type: 'vocalume-ocr-port'}, new URL(frame.src).origin, [channel.port2]);
        manga.port = channel.port1;
        resolve(channel.port1);
      }, {once: true});
      frame.addEventListener('error', reject, {once: true});
    });
    document.documentElement.append(frame);
    return manga.framePromise;
  }
  async function runManga({srcUrl} = {}) {
    await ready;
    const revision = manga.revision;
    const current = () => extensionOn && revision === manga.revision;
    if (!current()) return;
    let crop = {x: 0, y: 0, w: innerWidth, h: innerHeight};
    if (srcUrl) {
      const image = [...document.images].filter(img => (img.currentSrc || img.src) === srcUrl && isVisible(img))
        .sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (image) {
        const rect = image.getBoundingClientRect();
        const x = Math.max(0, rect.left), y = Math.max(0, rect.top);
        crop = {x, y, w: Math.min(innerWidth, rect.right) - x, h: Math.min(innerHeight, rect.bottom) - y};
      }
    }
    showPill('manga', () => [message(t('正在辨識畫面上的文字…'))]);
    // Hide our own overlays and the pill so the capture shows only the page.
    const hidden = [manga.layer, ui?.host].filter(Boolean);
    hidden.forEach(element => { element.style.visibility = 'hidden'; });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    let capture;
    try { if (current()) capture = await chrome.runtime.sendMessage({type: 'reader-capture'}); } catch (error) { capture = {ok: false, error: error.message}; }
    hidden.forEach(element => { element.style.visibility = ''; });
    if (!current()) return;
    if (!capture?.ok) { showPill('manga', () => [message(t('無法擷取畫面。請在這個分頁按 VocaLume 圖示、右鍵選單或快捷鍵再試一次。'))]); return; }
    // Drop earlier boxes that overlap the area being read again.
    manga.items = manga.items.filter(item => {
      const overlaps = item.element.getBoundingClientRect();
      const inside = overlaps.left < crop.x + crop.w && overlaps.right > crop.x && overlaps.top < crop.y + crop.h && overlaps.bottom > crop.y;
      if (inside) item.element.remove();
      return !inside;
    });
    const port = await ocrFrame();
    if (!current()) return;
    const id = manga.nextId++;
    const placed = new Map();
    const finished = new Promise(resolve => {
      manga.requests.set(id, data => {
        if (!current() || data.type === 'cancel') { resolve({type:'cancel'}); return; }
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
    port.postMessage({id, type: 'ocr', dataUrl: capture.text, crop, viewport: {w: innerWidth, h: innerHeight}, target: settings.target, lang: pageLang(), glossary: settings.glossary});
    const result = await finished;
    if (!current()) return;
    if (result.type === 'error') showPill('manga', () => [message(t('翻譯失敗，請再試一次。')), button(t('清除漫畫譯文'), clearManga)]);
    else if (placed.size) showPill('manga', () => [message(t('漫畫翻譯完成：{count} 個對話框。點一下譯文可看原文。', {count: placed.size})), button(t('清除漫畫譯文'), clearManga)]);
  }

  // ---------- commands from the popup, context menu and shortcuts ----------
  chrome.runtime.onMessage.addListener(function readerCommand(payload, sender, reply) {
    if (initialChanges && ['reader-state', 'reader-manga-clear', 'reader-page', 'reader-manga', 'reader-selection'].includes(payload?.type)) {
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
        startPage(payload.mode).then(respond, () => { if (top) reply?.({ok: false}); });
        return top;
      }
      case 'reader-selection':
        if (!translateSelection(payload.text) && payload.text === undefined && top && !getSelection()?.toString()) reply?.({ok: false});
        else reply?.({ok: true});
        return;
      case 'reader-manga':
        if (top || payload.frame === true) runManga(payload).catch(() => {});
        reply?.({ok: true});
        return;
      case 'reader-manga-clear':
        clearManga(); reply?.({ok: true});
        return;
      case 'reader-state':
        if (top) reply?.({ok: true, active: page.active, mode: page.mode, done: page.done, total: page.blocks.size, pending: page.pending, failed: page.failed, manga: manga.items.length, auto: settings.autoSites[host] === true});
        return;
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !SETTING_KEYS.some(name => changes[name])) return;
    const values = {};
    for (const name of SETTING_KEYS) if (changes[name]) values[name] = changes[name].newValue;
    if (initialChanges) {
      if (changes.translationEnabled || changes.extensionEnabled) {
        ++epoch;
        autoOnLoad = false;
      }
      Object.assign(initialChanges, values);
      return;
    }
    const profileChanged = changes.writingQuality || changes.writingStyle || changes.speechMode;
    const targetChanged = changes.languageSettings && changes.languageSettings.newValue?.readTarget !== changes.languageSettings.oldValue?.readTarget;
    applySettings(values);
    const powerChanged = changes.extensionEnabled || changes.translationEnabled;
    if (powerChanged && !extensionOn) {
      stopPage();
      ui?.host?.remove();
      for (const job of queue.splice(0)) job.reject(new Error('cancelled'));
    }
    if (profileChanged || targetChanged || changes.readerGlossary || powerChanged) {
      epoch++; activeSelections.clear(); memo.clear(); previews.clear(); restoreSelections(); clearManga();
      for (const job of urgent.splice(0)) job.reject(new Error('cancelled'));
    }
    if (changes.extensionEnabled && !changes.translationEnabled && extensionOn && settings.autoSites[host] && !page.active && (top || document.body?.innerText?.length > 200)) startPage();
    if (changes.readerSubtitles || targetChanged || changes.readerGlossary || powerChanged || profileChanged) {
      applySubtitleSettings(Boolean(changes.speechMode));
    }
    if (profileChanged && page.active) stopPage();
    if ((targetChanged || changes.readerGlossary) && page.active) { stopPage(); startPage(); }
  });
  ready.then(() => {
    applySubtitleSettings();
    if (autoOnLoad && extensionOn && settings.autoSites[host] && (top || document.body?.innerText?.length > 200)) startPage();
  });
  // Exposed for tests only.
  globalThis.__vocalumeReaderInternals = {collectBlocks, currentSubtitle, translate, settings, page};
})();
