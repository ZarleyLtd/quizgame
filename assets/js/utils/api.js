/** Calls the QuizGame API. Old-style JavaScript: the TV page uses this. */
(function (global) {
  'use strict';

  var TIMEOUT_MS = 15000;

  /** Resolves with the data. Rejects with an Error whose message can be shown, and a `code`. */
  function call(action, body) {
    var payload = { action: action };
    Object.keys(body || {}).forEach(function (k) { payload[k] = body[k]; });

    var request = fetch(global.QUIZGAME_CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(payload)
    }).then(function (r) { return r.json(); });
    var limit = new Promise(function (resolve, reject) {
      setTimeout(function () { reject(new Error('timeout')); }, TIMEOUT_MS);
    });

    return Promise.race([request, limit]).then(function (reply) {
      if (!reply.error) return reply.data;
      var e = new Error(reply.error);
      e.code = reply.code || 'ERROR';
      throw e;
    }, function () {
      var e = new Error('No connection. Please try again');
      e.code = 'OFFLINE';
      throw e;
    });
  }

  global.QuizApi = { call: call };
})(window);
