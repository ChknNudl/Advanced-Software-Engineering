const $ = (id) => document.getElementById(id);

export function setupSemanticAudit({ api, getContext, onInjected, notice }) {
  const host = document.createElement('div');
  host.id = 'semantic-audit-host';
  host.innerHTML = `<dialog id="audit-dialog" class="community-dialog" aria-labelledby="audit-heading"><div class="community-top"><div><p class="eyebrow">SEMANTIC AUDITOR</p><h2 id="audit-heading">Document semantic audit</h2></div><button type="button" class="icon-close" id="audit-close" aria-label="Close semantic audit">×</button></div><p id="audit-context" class="muted"></p><section class="profile-section writing-controls"><p id="audit-status" role="status">Ready to inspect document.</p><label class="checkbox-row"><input id="audit-consent" type="checkbox" /> <span>I consent to sending document text externally if an external AI provider is configured (local fallback mode runs offline).</span></label><div class="dialog-actions"><button id="audit-run" class="primary" type="button">Run semantic audit</button><button id="audit-inject" type="button" disabled>Inject into document</button></div><p id="audit-summary"></p><div id="audit-findings"></div></section><p id="audit-error" role="alert"></p></dialog>`;
  document.body.append(host);

  const button = document.createElement('button');
  button.id = 'open-audit';
  button.type = 'button';
  button.className = 'text-button audit-button';
  button.title = 'Semantic audit';
  button.setAttribute('aria-label', button.title);
  button.innerHTML =
    '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block"><path d="M5 17V3.5"/><path d="M5 4.5h10l-2 3.5 2 3.5H5"/></svg>';
  $('open-writing').before(button);

  let target,
    version,
    latestReport = null,
    auditedMarkdown = null,
    auditedDocId = null,
    auditedHash = null,
    running = false,
    injecting = false,
    epoch = 0;

  const currentMarkdown = (ctx) =>
    $('markdown')?.value ?? ctx.current?.markdown ?? '';

  const isStale = (ctx) =>
    !latestReport ||
    !ctx.current ||
    ctx.current.id !== auditedDocId ||
    currentMarkdown(ctx) !== auditedMarkdown;

  const canInject = () => {
    const ctx = getContext();
    return Boolean(
      !running &&
      !injecting &&
      latestReport &&
      !isStale(ctx) &&
      ctx.ready !== false &&
      (ctx.pending ?? 0) === 0 &&
      ctx.current &&
      ctx.current.id === target &&
      ['owner', 'edit'].includes(ctx.current.role),
    );
  };

  const syncButtons = () => {
    const ctx = getContext();
    $('audit-run').disabled = running || injecting || !ctx.current;
    $('audit-inject').disabled = !canInject();
  };

  const renderFindings = (report) => {
    $('audit-summary').textContent = report.overallSummary;
    $('audit-findings').replaceChildren();
    if (!report.findings.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'No findings returned for this audit.';
      $('audit-findings').append(p);
      return;
    }
    for (const item of report.findings) {
      const row = document.createElement('div');
      row.className = 'share-row';
      const text = document.createElement('span');
      text.textContent = `[${item.severity.toUpperCase()}] ${item.category}: ${item.summary} — ${item.recommendation}`;
      row.append(text);
      $('audit-findings').append(row);
    }
  };

  const reset = () => {
    ++epoch;
    target = undefined;
    version = undefined;
    latestReport = null;
    auditedMarkdown = null;
    auditedDocId = null;
    auditedHash = null;
    if ($('audit-consent')) $('audit-consent').checked = false;
    $('audit-summary').textContent = '';
    $('audit-error').textContent = '';
    $('audit-findings').replaceChildren();
    if ($('audit-dialog')?.open) $('audit-dialog').close();
    syncButtons();
  };

  $('markdown')?.addEventListener('input', () => {
    if (latestReport && isStale(getContext())) {
      $('audit-status').textContent =
        'Document changed since this audit ran. Run the semantic audit again before injecting.';
      syncButtons();
    }
  });

  $('audit-close').onclick = () => $('audit-dialog').close();
  $('audit-dialog').addEventListener('close', () => {
    ++epoch;
  });

  button.onclick = () => {
    const ctx = getContext();
    if (!ctx.current) return;
    ++epoch;
    target = ctx.current.id;
    version = ctx.current.version;
    latestReport = null;
    auditedMarkdown = null;
    auditedDocId = null;
    auditedHash = null;
    if ($('audit-consent')) $('audit-consent').checked = false;
    $('audit-context').textContent =
      `${ctx.current.title} · saved version ${version}`;
    $('audit-status').textContent =
      'Inspect findings first before injecting into the document.';
    $('audit-summary').textContent = '';
    $('audit-error').textContent = '';
    $('audit-findings').replaceChildren();
    syncButtons();
    $('audit-dialog').showModal();
  };

  $('audit-run').onclick = async () => {
    const ctx = getContext();
    if (!ctx.current || running || ctx.current.id !== target) return;
    running = true;
    const token = epoch;
    latestReport = null;
    auditedMarkdown = null;
    auditedDocId = null;
    auditedHash = null;
    syncButtons();
    $('audit-error').textContent = '';
    $('audit-status').textContent = 'Running semantic audit…';
    try {
      const markdown = currentMarkdown(ctx);
      const consent = Boolean($('audit-consent')?.checked);
      const result = await api(`/documents/${ctx.current.id}/audit`, 'POST', {
        markdown,
        consent,
      });
      if (token !== epoch) return;
      latestReport = result.report;
      auditedMarkdown = markdown;
      auditedDocId = ctx.current.id;
      auditedHash = result.contentHash ?? null;
      $('audit-status').textContent =
        result.mode === 'llm'
          ? 'Audit complete via configured LLM. Review findings below.'
          : 'Audit complete in local mock mode (no API key set). Review findings below.';
      renderFindings(result.report);
    } catch (error) {
      if (token === epoch) {
        $('audit-status').textContent = 'Audit did not complete.';
        $('audit-error').textContent = error.message;
      }
    } finally {
      running = false;
      syncButtons();
    }
  };

  $('audit-inject').onclick = async () => {
    const ctx = getContext();
    if (!ctx.current || !latestReport) return;
    if (isStale(ctx)) {
      $('audit-status').textContent =
        'Document changed since this audit ran. Run the semantic audit again before injecting.';
      syncButtons();
      return;
    }
    if (ctx.ready === false || (ctx.pending ?? 0) > 0) {
      $('audit-status').textContent =
        'Waiting for current edits to sync before injecting.';
      syncButtons();
      return;
    }
    injecting = true;
    const token = epoch;
    syncButtons();
    $('audit-error').textContent = '';
    $('audit-status').textContent =
      'Injecting validated audit notes into document…';
    try {
      const result = await api(
        `/documents/${ctx.current.id}/audit/inject`,
        'POST',
        { report: latestReport, contentHash: auditedHash },
      );
      if (token !== epoch) return;
      latestReport = null;
      auditedMarkdown = null;
      auditedDocId = null;
      auditedHash = null;
      $('audit-status').textContent = 'Injected into document via Yjs state.';
      if (onInjected) await onInjected(result.document);
    } catch (error) {
      if (token === epoch) {
        $('audit-status').textContent = 'Injection failed.';
        $('audit-error').textContent = error.message;
      }
    } finally {
      injecting = false;
      if (token === epoch) syncButtons();
    }
  };

  const refresh = () => {
    syncButtons();
  };

  return { reset, refresh };
}
