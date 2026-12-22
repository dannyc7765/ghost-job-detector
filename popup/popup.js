/* Ghost Job Detector — popup: application tracker, follow-up reminders, CSV export. */
(function () {
  'use strict';

  const G = globalThis.GJD;
  const Store = globalThis.GJDStore;

  const STATUSES = [
    ['applied', 'Applied'],
    ['interviewing', 'Interviewing'],
    ['offer', 'Offer'],
    ['rejected', 'Rejected'],
    ['ghosted', 'Ghosted'],
    ['withdrawn', 'Withdrawn'],
    ['seen', 'Remove from applications'],
  ];
  const FOLLOW_UP_DAYS = 7;
  const GHOSTED_DAYS = 21;

  let tab = 'applied';
  const $ = (sel) => document.querySelector(sel);
  const daysSince = (ts) => Math.floor((Date.now() - ts) / G.DAY_MS);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const isApplication = (j) => j.status && j.status !== 'seen';
  const needsFollowUp = (j) => j.status === 'applied' && j.appliedAt && daysSince(j.appliedAt) >= FOLLOW_UP_DAYS;

  function pill(job) {
    const level = job.level || 'unknown';
    const text = job.score == null ? (level === 'closed' ? 'closed' : '?') : job.score;
    return `<span class="pill ${level}" title="Ghost risk score">${text}</span>`;
  }

  function followUpHint(job) {
    const d = daysSince(job.appliedAt);
    if (d >= GHOSTED_DAYS) {
      return `<div class="hint ghost">${d} days of silence. Mark it ghosted and spend your energy elsewhere.</div>`;
    }
    return `<div class="hint">No reply after ${d} days. Send a short follow-up to the recruiter or hiring manager.</div>`;
  }

  function applicationRow(job, withHint) {
    const d = job.appliedAt ? daysSince(job.appliedAt) : null;
    const when = d == null ? '' : d === 0 ? 'applied today' : `applied ${d}d ago`;
    const options = STATUSES.map(([v, l]) => `<option value="${v}" ${v === job.status ? 'selected' : ''}>${l}</option>`).join('');
    return `
      <div class="row">
        <div class="main">
          <a data-url="${esc(job.url)}" title="${esc(job.title)}">${esc(job.title)}</a>
          <div class="sub">${esc(job.company || 'Unknown company')} · ${when} · ${pill(job)}</div>
          ${withHint ? followUpHint(job) : ''}
        </div>
        <select data-key="${esc(job.key)}">${options}</select>
      </div>`;
  }

  function seenRow(job) {
    const action = isApplication(job)
      ? `<span class="sub">✓ ${esc(job.status)}</span>`
      : `<button data-apply="${esc(job.key)}">I applied</button>`;
    return `
      <div class="row">
        <div class="main">
          <a data-url="${esc(job.url)}" title="${esc(job.title)}">${esc(job.title)}</a>
          <div class="sub">${esc(job.company || 'Unknown company')} · viewed ${G.formatDate(job.lastSeen)} · ${pill(job)}</div>
        </div>
        ${action}
      </div>`;
  }

  async function render() {
    const jobs = await Store.allJobs();
    const apps = jobs.filter(isApplication).sort((a, b) => (b.appliedAt || 0) - (a.appliedAt || 0));
    const followups = apps.filter(needsFollowUp).sort((a, b) => a.appliedAt - b.appliedAt);
    const thisWeek = apps.filter((j) => j.appliedAt && daysSince(j.appliedAt) < 7).length;
    const heardBack = apps.filter((j) => ['interviewing', 'offer', 'rejected'].includes(j.status)).length;
    const ghostsAvoided = jobs.filter((j) => j.level === 'high' && !isApplication(j)).length;

    $('#stats').innerHTML = [
      [apps.length, 'applications'],
      [thisWeek, 'this week'],
      [apps.length ? `${Math.round((heardBack / apps.length) * 100)}%` : '–', 'heard back'],
      [ghostsAvoided, 'ghosts flagged'],
    ].map(([n, l]) => `<div class="stat"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('');

    $('#followup-count').textContent = followups.length || '';

    let html = '';
    if (tab === 'applied') {
      html = apps.length
        ? apps.map((j) => applicationRow(j, false)).join('')
        : '<div class="empty">No applications yet.<br>Open a job on LinkedIn or Indeed and click <b>I applied</b> in the panel.</div>';
    } else if (tab === 'followup') {
      html = followups.length
        ? followups.map((j) => applicationRow(j, true)).join('')
        : `<div class="empty">Nothing to chase right now. Applications show up here after ${FOLLOW_UP_DAYS} days without a reply.</div>`;
    } else {
      const recent = jobs.sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 50);
      html = recent.length
        ? recent.map(seenRow).join('')
        : '<div class="empty">Jobs you open on LinkedIn or Indeed will appear here with their ghost-risk score.</div>';
    }
    $('#list').innerHTML = html;
  }

  // --- events ---------------------------------------------------------------
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tab]');
    if (!btn) return;
    tab = btn.dataset.tab;
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b === btn));
    render();
  });

  $('#list').addEventListener('click', async (e) => {
    const link = e.target.closest('a[data-url]');
    if (link) {
      chrome.tabs.create({ url: link.dataset.url });
      return;
    }
    const apply = e.target.closest('button[data-apply]');
    if (apply) {
      await Store.updateJob(apply.dataset.apply, { status: 'applied', appliedAt: Date.now() });
      render();
    }
  });

  $('#list').addEventListener('change', async (e) => {
    const sel = e.target.closest('select[data-key]');
    if (!sel) return;
    const patch = { status: sel.value, statusChangedAt: Date.now() };
    if (sel.value === 'seen') patch.appliedAt = null;
    await Store.updateJob(sel.dataset.key, patch);
    render();
  });

  $('#export').addEventListener('click', async () => {
    const jobs = (await Store.allJobs()).filter(isApplication);
    const cols = ['title', 'company', 'site', 'status', 'applied_at', 'days_since_applied', 'ghost_score', 'first_seen', 'url'];
    // Titles and companies come from web pages. A leading = + - @ would run as a formula in Excel.
    const cell = (v) => `"${String(v == null ? '' : v).replace(/^(?=[=+\-@\t\r])/, "'").replace(/"/g, '""')}"`;
    const rows = jobs.map((j) => [
      j.title, j.company, j.site, j.status,
      j.appliedAt ? new Date(j.appliedAt).toISOString().slice(0, 10) : '',
      j.appliedAt ? daysSince(j.appliedAt) : '',
      j.score == null ? '' : j.score,
      new Date(j.firstSeen).toISOString().slice(0, 10),
      j.url,
    ].map(cell).join(','));
    const blob = new Blob([[cols.join(','), ...rows].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `job-applications-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  $('#settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

  $('#clear').addEventListener('click', async () => {
    if (confirm('Delete all tracked jobs, applications and settings? This cannot be undone. Export a CSV first if you want a copy.')) {
      await Store.clearAll();
      render();
    }
  });

  render();
})();
