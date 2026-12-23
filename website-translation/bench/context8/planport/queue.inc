  // Isolate cached line results by owner. A sentence translated as one
  // member of a pack must not serve another paragraph, tab or selection.
  const lineOwners = new WeakMap();
  let lastLineOwner = 0;
  function lineRequest(owner, text, direction, generation, run) {
    if (!settings.desktop || settings.target !== 'zh' || !page.active ||
        page.mode !== 'bilingual' || page.blocks.size < 8 || !['en-zh','ja-zh'].includes(direction) ||
        !owner?.matches('nav li, nav a, aside li, article li, article td, article th__BODY_SELECTOR__') ||
        text.length > (direction === 'ja-zh' ? 44 : 144) || /[\r\n<>]/u.test(text)) return;
    if (!lineOwners.has(owner)) lineOwners.set(owner, ++lastLineOwner);
    return {text, direction, generation, run, id: lineOwners.get(owner), entry: page.blocks.get(owner)};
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
  function takeLines(first) {
    if (!first.pack || !page.lead || jumped || urgent.length || !queue[0]?.pack) return null;
    const jobs = [first];
    for (const job of queue) {
      const prior = jobs[jobs.length - 1];
      if (jobs.length >= 8 || !job.pack || job.pack.direction !== first.pack.direction ||
          prior.owner.nextElementSibling !== job.owner || job.owner.tagName !== first.owner.tagName ||
          job.owner.parentElement !== first.owner.parentElement || job.initial !== first.initial) break;
      jobs.push(job);
    }
    if (jobs.length < 2) return null;
    const plan = T.lineBatch(jobs.map(job => job.pack.text), first.pack.direction);
    if (!plan) return null;
    jobs.length = plan.segments.length;
    for (const job of jobs) {
      if (!lineCurrent(job)) return null;
      const p = job.pack;
      if (!(job.owner.matches('p')
        ? T.safeShortBody(job.owner, p.text, page.blocks, p.run, p.direction)
        : T.safeLabel(job.owner, p.text))) return null;
    }
    queue.splice(0, jobs.length - 1);
    return {jobs, text: plan.text};
  }
  async function sendLines(batch) {
    const {jobs, text} = batch;
    const {direction, run} = jobs[0].pack;
    let results;
    try {
      // Dedicated local-only route, no generic reader/cloud fallback.
      const reply = await chrome.runtime.sendMessage({type: 'reader-local-lines', pageRun: run, text, direction});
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
