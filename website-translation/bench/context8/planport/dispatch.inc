    if (message?.type === 'reader-local-lines') {
      const {direction, pageRun, text} = message;
      const lines = typeof text === 'string' && text.length <= (direction === 'ja-zh' ? 230 : 420) ? text.split('\n') : [];
      if (!sender.documentId || sender.frameId !== 0 || sender.tab?.active !== true ||
          !Number.isInteger(sender.tab.id) || !Number.isSafeInteger(pageRun) || pageRun < 1 ||
          !['ja-zh','en-zh'].includes(direction) || lines.length < 2 || lines.length > 8 ||
          lines.some((line, i) => !line.startsWith('[0' + (i + 1) + '] ') || !line.slice(5).trim() ||
            /[\p{N}\p{C}@<>[\]]/u.test(line.slice(5)))) {
        reply({ok: false, error: 'cancelled'});
        return;
      }
      const run = sender.documentId + ':' + pageRun;
      Promise.resolve().then(() => translate(text, direction, [], false, 'local-lines', undefined, run))
        .then(value => reply({ok: true, text: value}), error => reply({ok: false, error: error?.message || 'failed'}));
      return true;
    }
