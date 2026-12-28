/** Small helpers for building pages. Old-style JavaScript: the TV page uses this. */
(function (global) {
  'use strict';

  /** el('p', 'big', 'text', childNode, [more]): text is always inserted as text, never as HTML. */
  function el(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    add(node, Array.prototype.slice.call(arguments, 2));
    return node;
  }

  function add(node, children) {
    children.forEach(function (child) {
      if (child == null || child === false) return;
      if (Array.isArray(child)) add(node, child);
      else node.appendChild(child.nodeType ? child : document.createTextNode(String(child)));
    });
  }

  function button(label, className, onClick) {
    var b = el('button', className, label);
    b.type = 'button';
    b.onclick = function () { onClick(b); };
    return b;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
    return node;
  }

  /** 12500 → "12,500" */
  function number(n) {
    return String(n).replace(/\B(?=(\d{3})+$)/g, ',');
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many || one + 's');
  }

  function param(name) {
    var m = new RegExp('[?&]' + name + '=([^&#]*)').exec(location.search);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem('quizgame_' + key));
      if (value === null) localStorage.removeItem('quizgame_' + key);
      else localStorage.setItem('quizgame_' + key, JSON.stringify(value));
    } catch (e) {}
    return null;
  }

  global.Dom = { el: el, add: add, button: button, clear: clear, number: number, plural: plural, param: param, store: store };
  global.TEAMS = ['', 'Red', 'Blue', 'Green', 'Orange', 'Purple', 'Pink'];
})(window);
