/**
 * The "QuizGame by JP" heading. The logo itself is wired up by jp-logo.js, which must load after this file.
 * Old-style JavaScript: the TV pages use this.
 */
(function (global) {
  'use strict';

  // jp-logo.js needs this, and browsers before Chromium 86 (such as the owner's TV) don't have it.
  if (!Element.prototype.replaceChildren) {
    Element.prototype.replaceChildren = function () {
      while (this.firstChild) this.removeChild(this.firstChild);
      for (var i = 0; i < arguments.length; i++) this.appendChild(arguments[i]);
    };
  }

  var playing = '';

  /** Plays the logo animation the first time this screen shows a game. `game` identifies it, for example "ABCD 1". */
  function greet(screen, game) {
    if (playing === game) return;
    playing = game;
    if (Dom.store('logo_' + screen) === game) return; // the page was only reloaded
    Dom.store('logo_' + screen, game);
    var tries = 0;
    var timer = setInterval(function () {
      var logo = document.querySelector('.brand .jp-logo');
      var ready = logo && logo.querySelector('svg'); // until then a tap does nothing
      if (ready) logo.click();
      if (ready || ++tries > 40) clearInterval(timer);
    }, 500);
  }

  global.Brand = { greet: greet };
})(window);
