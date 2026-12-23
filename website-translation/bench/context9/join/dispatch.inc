    if (message?.type === 'reader-local-lines') {
      const {direction, pageRun, text} = message;
      const lines = typeof text === 'string' && text.length <= (direction === 'ja-zh' ? 400 : 1000) ? text.split('\n') : [];
      if (!sender.documentId || sender.frameId !== 0 || sender.tab?.active !== true ||
          !Number.isInteger(sender.tab.id) || !Number.isSafeInteger(pageRun) || pageRun < 1 ||
          !['ja-zh','en-zh'].includes(direction) || lines.length < 2 || lines.length > 8 ||
          lines.some(line => !line.trim() || line !== line.trim() || /[\p{Cc}\u2028\u2029<>]/u.test(line))) {
        reply({ok: false, error: 'cancelled'});
        return;
      }
      const run = sender.documentId + ':' + pageRun;
      const heading = direction === 'en-zh' && validExcerpt(message.pageHeading, 'en') ? message.pageHeading : undefined;
      Promise.resolve().then(() => translate(text, direction, [], false, 'local-lines', undefined, run, heading))
        .then(value => reply({ok: true, text: value}), error => reply({ok: false, error: error?.message || 'failed'}));
      return true;
    }
