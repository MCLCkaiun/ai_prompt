(function () {
  'use strict';

  var DATA_URL = 'data/prompts.json';
  var DEBOUNCE_MS = 150;

  var allPrompts = [];
  var promptsById = new Map();
  var selectedCategories = new Set();

  // セッション中の入力値を保持する(localStorage は使わない)。
  // key: prompt.id, value: { key: value }
  var sessionValues = new Map();
  // key: prompt.id, value: Set of variable keys that have already had a value at least once
  var everFilled = new Map();

  var els = {};

  function normalize(str) {
    if (!str) return '';
    return String(str)
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[ァ-ヶ]/g, function (ch) {
        return String.fromCharCode(ch.charCodeAt(0) - 0x60);
      });
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function highlightHTML(text, normQuery) {
    if (!text) return '';
    if (!normQuery) return escapeHtml(text);
    var normText = normalize(text);
    var idx = normText.indexOf(normQuery);
    if (idx === -1) return escapeHtml(text);
    var before = text.slice(0, idx);
    var match = text.slice(idx, idx + normQuery.length);
    var after = text.slice(idx + normQuery.length);
    return escapeHtml(before) + '<mark>' + escapeHtml(match) + '</mark>' + escapeHtml(after);
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function debounce(fn, delay) {
    var timer;
    return function () {
      var args = arguments;
      clearTimeout(timer);
      timer = setTimeout(function () {
        fn.apply(null, args);
      }, delay);
    };
  }

  function haystackOf(prompt) {
    return [prompt.title, prompt.summary, prompt.template]
      .concat(prompt.tags || [])
      .filter(Boolean)
      .join(' ');
  }

  function matchesQuery(prompt, normQuery) {
    if (!normQuery) return true;
    return normalize(haystackOf(prompt)).indexOf(normQuery) !== -1;
  }

  function matchesCategory(prompt) {
    return selectedCategories.size === 0 || selectedCategories.has(prompt.category);
  }

  function getValues(promptId) {
    if (!sessionValues.has(promptId)) sessionValues.set(promptId, {});
    return sessionValues.get(promptId);
  }

  function getEverFilled(promptId) {
    if (!everFilled.has(promptId)) everFilled.set(promptId, new Set());
    return everFilled.get(promptId);
  }

  function fillTemplate(template, values) {
    return template.replace(/\{\{([^}]+)\}\}/g, function (match, key) {
      var val = values[key];
      return val ? val : match;
    });
  }

  function renderConsoleHTML(template, values, flashKeys) {
    var escaped = escapeHtml(template);
    return escaped.replace(/\{\{([^}]+)\}\}/g, function (match, key) {
      var val = values[key];
      var flashClass = flashKeys && flashKeys.has(key) ? ' is-flash' : '';
      if (val) {
        return '<span class="var-fill' + flashClass + '" data-var="' + escapeHtml(key) + '">' + escapeHtml(val) + '</span>';
      }
      return '<span class="var-empty" data-var="' + escapeHtml(key) + '">' + escapeHtml(match) + '</span>';
    });
  }

  function updatePreview(prompt, detailEl, flashKey) {
    var values = getValues(prompt.id);
    var flashKeys = new Set();
    if (flashKey) flashKeys.add(flashKey);
    var consoleBody = detailEl.querySelector('.console-panel__body');
    consoleBody.innerHTML = renderConsoleHTML(prompt.template, values, flashKeys);

    if (flashKey && !prefersReducedMotion()) {
      var flashed = consoleBody.querySelectorAll('.var-fill.is-flash');
      flashed.forEach(function (el) {
        setTimeout(function () {
          el.classList.remove('is-flash');
        }, 900);
      });
    }
  }

  function onVariableInput(prompt, detailEl, key, rawValue) {
    var values = getValues(prompt.id);
    var filled = getEverFilled(prompt.id);
    var wasEmpty = !values[key];
    values[key] = rawValue;

    var flashKey = null;
    if (wasEmpty && rawValue && !filled.has(key)) {
      filled.add(key);
      flashKey = key;
    }

    updatePreview(prompt, detailEl, flashKey);
  }

  function renderVariableForm(prompt, detailEl) {
    if (!prompt.variables || prompt.variables.length === 0) return '';
    var values = getValues(prompt.id);
    var fields = prompt.variables.map(function (v) {
      var fieldId = 'field-' + prompt.id + '-' + v.key;
      var value = values[v.key] || '';
      if (v.type === 'textarea') {
        return (
          '<div class="variable-field">' +
            '<label class="variable-field__label" for="' + escapeHtml(fieldId) + '">' + escapeHtml(v.label) + '</label>' +
            '<textarea class="variable-field__textarea" id="' + escapeHtml(fieldId) + '" data-var-key="' + escapeHtml(v.key) + '" placeholder="' + escapeHtml(v.placeholder || '') + '">' + escapeHtml(value) + '</textarea>' +
          '</div>'
        );
      }
      return (
        '<div class="variable-field">' +
          '<label class="variable-field__label" for="' + escapeHtml(fieldId) + '">' + escapeHtml(v.label) + '</label>' +
          '<input class="variable-field__input" type="text" id="' + escapeHtml(fieldId) + '" data-var-key="' + escapeHtml(v.key) + '" placeholder="' + escapeHtml(v.placeholder || '') + '" value="' + escapeHtml(value) + '">' +
        '</div>'
      );
    }).join('');
    return '<div class="variable-form">' + fields + '</div>';
  }

  function wireVariableForm(prompt, detailEl) {
    var inputs = detailEl.querySelectorAll('[data-var-key]');
    inputs.forEach(function (input) {
      var key = input.dataset.varKey;
      input.addEventListener('input', function () {
        onVariableInput(prompt, detailEl, key, input.value);
      });
    });
  }

  function copyPrompt(prompt, btnEl) {
    var values = getValues(prompt.id);
    var text = fillTemplate(prompt.template, values);
    var feedback = detailFeedbackFor(btnEl);
    doCopy(text, feedback);
  }

  function detailFeedbackFor(btnEl) {
    return btnEl.parentElement.querySelector('.copy-feedback');
  }

  function doCopy(text, feedbackEl) {
    function showFeedback(msg) {
      feedbackEl.textContent = msg;
      feedbackEl.classList.add('is-visible');
      setTimeout(function () {
        feedbackEl.classList.remove('is-visible');
      }, 1600);
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { showFeedback('コピーしました'); },
        function () { showFeedback('コピーできませんでした'); }
      );
      return;
    }

    var textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
      showFeedback('コピーしました');
    } catch (err) {
      showFeedback('コピーできませんでした');
    }
    document.body.removeChild(textarea);
  }

  function copyLink(id, btnEl) {
    var url = location.origin + location.pathname + '#' + id;
    doCopy(url, detailFeedbackFor(btnEl));
  }

  function toggleCard(li, options) {
    options = options || {};
    var header = li.querySelector('.prompt-card__header');
    var detail = li.querySelector('.prompt-card__detail');
    var shouldExpand = typeof options.forceExpand === 'boolean'
      ? options.forceExpand
      : header.getAttribute('aria-expanded') !== 'true';

    header.setAttribute('aria-expanded', String(shouldExpand));
    detail.hidden = !shouldExpand;

    if (shouldExpand && options.updateHash !== false) {
      history.replaceState(null, '', '#' + li.id);
    }
  }

  function createCardElement(prompt, normQuery) {
    var li = document.createElement('li');
    li.className = 'prompt-card';
    li.id = prompt.id;

    var detailId = 'detail-' + prompt.id;
    var hasVariables = prompt.variables && prompt.variables.length > 0;

    li.innerHTML =
      '<div class="prompt-card__header" role="button" tabindex="0" aria-expanded="false" aria-controls="' + detailId + '">' +
        '<span class="prompt-card__main">' +
          '<span class="prompt-card__title-row">' +
            '<span class="prompt-card__title">' + highlightHTML(prompt.title, normQuery) + '</span>' +
          '</span>' +
          '<span class="prompt-card__category">' + escapeHtml(prompt.category) + '</span>' +
          '<p class="prompt-card__summary">' + highlightHTML(prompt.summary, normQuery) + '</p>' +
        '</span>' +
        '<svg class="prompt-card__chevron" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">' +
          '<path d="M2 4l5 6 5-6" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
        '</svg>' +
      '</div>' +
      '<div class="prompt-card__detail" id="' + detailId + '" hidden>' +
        (prompt.tips ? '<p class="prompt-card__tips">' + escapeHtml(prompt.tips) + '</p>' : '') +
        (hasVariables ? renderVariableForm(prompt) : '') +
        '<div class="console-panel">' +
          '<p class="console-panel__label">プレビュー</p>' +
          '<pre class="console-panel__body"></pre>' +
        '</div>' +
        '<div class="prompt-detail-actions">' +
          '<button type="button" class="copy-prompt-btn">プロンプトをコピー</button>' +
          '<button type="button" class="copy-link-btn">リンクをコピー</button>' +
          '<span class="copy-feedback" aria-live="polite"></span>' +
        '</div>' +
      '</div>';

    var header = li.querySelector('.prompt-card__header');
    var detailEl = li.querySelector('.prompt-card__detail');

    header.addEventListener('click', function () {
      toggleCard(li);
    });
    header.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        toggleCard(li);
      }
    });

    if (hasVariables) {
      wireVariableForm(prompt, detailEl);
    }
    updatePreview(prompt, detailEl, null);

    var copyPromptBtn = li.querySelector('.copy-prompt-btn');
    copyPromptBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      copyPrompt(prompt, copyPromptBtn);
    });

    var copyLinkBtn = li.querySelector('.copy-link-btn');
    copyLinkBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      copyLink(prompt.id, copyLinkBtn);
    });

    return li;
  }

  function renderList(filtered, normQuery) {
    els.promptList.innerHTML = '';
    var frag = document.createDocumentFragment();
    filtered.forEach(function (prompt) {
      frag.appendChild(createCardElement(prompt, normQuery));
    });
    els.promptList.appendChild(frag);
  }

  function updateResultStatus(count) {
    if (count === 0) {
      els.resultStatus.textContent = '';
      els.emptyState.hidden = false;
      els.promptList.hidden = true;
    } else {
      els.emptyState.hidden = true;
      els.promptList.hidden = false;
      els.resultStatus.textContent = count + '件を表示中(全' + allPrompts.length + '件)';
    }
  }

  function applyFiltersAndRender() {
    var query = els.searchInput.value.trim();
    var normQuery = normalize(query);
    var filtered = allPrompts
      .filter(matchesCategory)
      .filter(function (prompt) { return matchesQuery(prompt, normQuery); })
      .sort(function (a, b) { return a.title.localeCompare(b.title, 'ja'); });

    renderList(filtered, normQuery);
    updateResultStatus(filtered.length);
  }

  function updateChipStates() {
    var chips = els.categoryChips.querySelectorAll('.chip');
    chips.forEach(function (chip) {
      var cat = chip.dataset.category;
      var active = cat === '' ? selectedCategories.size === 0 : selectedCategories.has(cat);
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-pressed', String(active));
    });
  }

  function renderCategoryChips(categories) {
    categories.forEach(function (cat) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.dataset.category = cat;
      btn.setAttribute('aria-pressed', 'false');
      btn.textContent = cat;
      els.categoryChips.appendChild(btn);
    });

    els.categoryChips.addEventListener('click', function (e) {
      var btn = e.target.closest('.chip');
      if (!btn) return;
      var cat = btn.dataset.category;
      if (cat === '') {
        selectedCategories.clear();
      } else if (selectedCategories.has(cat)) {
        selectedCategories.delete(cat);
      } else {
        selectedCategories.add(cat);
      }
      updateChipStates();
      applyFiltersAndRender();
    });
  }

  function syncFromHash() {
    var id = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (!id) return;
    var li = document.getElementById(id);
    if (!li || !li.classList.contains('prompt-card')) return;
    toggleCard(li, { forceExpand: true, updateHash: false });
    requestAnimationFrame(function () {
      li.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    });
  }

  function showLoadError() {
    els.loadError.hidden = false;
    els.promptList.hidden = true;
    els.searchPanel.hidden = true;
    els.emptyState.hidden = true;
  }

  function wireGlobalKeyboardShortcut() {
    document.addEventListener('keydown', function (e) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      var tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      els.searchInput.focus();
    });
  }

  function init() {
    els.searchInput = document.getElementById('search-input');
    els.categoryChips = document.getElementById('category-chips');
    els.resultStatus = document.getElementById('result-status');
    els.promptList = document.getElementById('prompt-list');
    els.emptyState = document.getElementById('empty-state');
    els.loadError = document.getElementById('load-error');
    els.promptCount = document.getElementById('prompt-count');
    els.searchPanel = document.querySelector('.search-panel');

    els.searchInput.addEventListener('input', debounce(applyFiltersAndRender, DEBOUNCE_MS));
    wireGlobalKeyboardShortcut();
    window.addEventListener('hashchange', syncFromHash);

    fetch(DATA_URL, { cache: 'no-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        allPrompts = Array.isArray(data.prompts) ? data.prompts : [];
        promptsById = new Map(allPrompts.map(function (p) { return [p.id, p]; }));
        els.promptCount.textContent = allPrompts.length;

        renderCategoryChips(Array.isArray(data.categories) ? data.categories : []);
        applyFiltersAndRender();
        syncFromHash();
      })
      .catch(function (err) {
        console.error('prompts.json の読み込みに失敗しました', err);
        showLoadError();
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
