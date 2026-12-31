/**
 * Our settings for the shared feedback report button (feedback-report.js, synced from cursor-sites-shared/feedback/).
 * Only admins, and hosts an admin has allowed, can report. Only their phones load it. Never add this to the TV pages.
 */
(function () {
  'use strict';

  var VERSION = '2';
  var loaded = false;

  /** Keep in step with quizgame.may_report() in the database, which refuses anyone else. */
  function canReport() {
    var me = Dom.store('account');
    return !!me && (me.role === 'admin' || !!me.reports);
  }

  window.FeedbackReportConfig = {
    canReport: canReport,
    cachePrefix: 'quizgame-shell-',
    reportsUrl: function () { return document.body.getAttribute('data-page') === 'reports' ? '' : 'feedback.html'; },
    submit: function (report) {
      var full = { token: (Dom.store('account') || {}).token };
      Object.keys(report).forEach(function (k) { full[k] = report[k]; });
      return QuizApi.call('submitFeedback', full).then(function (r) {
        document.dispatchEvent(new CustomEvent('quizgame:reported'));
        return r;
      });
    },
    ui: {
      card: 'sheet fb-card', head: 'fb-head', title: 'fb-title', aside: 'fb-aside', body: 'fb-body', hint: 'hint', error: 'flag', actions: 'fb-actions',
      field: 'fb-field', label: 'fb-label', input: 'fb-input', button: 'fb-btn', primary: 'fb-send', quiet: 'quiet', small: 'fb-small', pen: 'quiet fb-pen'
    }
  };

  /** Loads the button for someone who can report, or shows or hides it if the account has changed. */
  function update() {
    if (window.FeedbackReport) return FeedbackReport.refresh();
    if (loaded || !canReport()) return;
    loaded = true;
    var css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'assets/css/feedback-report.css?v=' + VERSION;
    // Before our own styles, which adjust it.
    document.head.insertBefore(css, document.querySelector('link[rel=stylesheet]'));
    var script = document.createElement('script');
    script.src = 'assets/js/components/feedback-report.js?v=' + VERSION;
    script.onload = function () {
      FeedbackReport.addContext(function () { return window.feedbackContext ? window.feedbackContext() : null; });
    };
    css.onload = css.onerror = function () { document.body.appendChild(script); };
  }

  document.addEventListener('quizgame:account', update);
  update();
})();
