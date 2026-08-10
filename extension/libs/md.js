/**
 * 轻量 Markdown 渲染器（零依赖，Node 可单测）。
 * 安全策略：先转义 HTML 再套用白名单标签，不解析任何原始 HTML，避免 XSS。
 * 支持：标题、粗体/斜体、行内代码、代码块、有序/无序列表、引用、链接、分隔线、段落。
 */
(function (global) {
  'use strict';

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // 行内样式：`code`、**bold**、__bold__、*italic*、_italic_、[text](https://...)
  function renderInline(text) {
    var t = escapeHtml(text);
    t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    t = t.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
    t = t.replace(/(^|[^_])_([^_\s][^_]*)_/g, '$1<em>$2</em>');
    t = t.replace(
      /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    return t;
  }

  function render(md) {
    var lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
    var html = '';
    var i = 0;
    var inCode = false;
    var codeBuf = [];
    var listTag = null;
    var para = [];

    function closePara() {
      if (para.length) {
        html += '<p>' + para.join('<br>') + '</p>';
        para = [];
      }
    }

    function closeList() {
      if (listTag) {
        html += '</' + listTag + '>';
        listTag = null;
      }
    }

    function closeAll() {
      closePara();
      closeList();
    }

    while (i < lines.length) {
      var line = lines[i];

      if (/^\s*```/.test(line)) {
        closeAll();
        if (inCode) {
          html += '<pre><code>' + escapeHtml(codeBuf.join('\n')) + '</code></pre>';
          codeBuf = [];
          inCode = false;
        } else {
          inCode = true;
        }
        i += 1;
        continue;
      }
      if (inCode) {
        codeBuf.push(line);
        i += 1;
        continue;
      }

      var trimmed = line.trim();
      if (!trimmed) {
        closeAll();
        i += 1;
        continue;
      }

      var heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
      if (heading) {
        closeAll();
        var level = heading[1].length;
        html += '<h' + level + '>' + renderInline(heading[2]) + '</h' + level + '>';
        i += 1;
        continue;
      }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        closeAll();
        html += '<hr>';
        i += 1;
        continue;
      }

      if (/^>\s?/.test(trimmed)) {
        closePara();
        closeList();
        html += '<blockquote>' + renderInline(trimmed.replace(/^>\s?/, '')) + '</blockquote>';
        i += 1;
        continue;
      }

      var ul = /^[-*+]\s+(.*)$/.exec(trimmed);
      if (ul) {
        closePara();
        if (listTag !== 'ul') {
          closeList();
          html += '<ul>';
          listTag = 'ul';
        }
        html += '<li>' + renderInline(ul[1]) + '</li>';
        i += 1;
        continue;
      }

      var ol = /^\d+\.\s+(.*)$/.exec(trimmed);
      if (ol) {
        closePara();
        if (listTag !== 'ol') {
          closeList();
          html += '<ol>';
          listTag = 'ol';
        }
        html += '<li>' + renderInline(ol[1]) + '</li>';
        i += 1;
        continue;
      }

      closeList();
      para.push(renderInline(line));
      i += 1;
    }

    if (inCode) {
      html += '<pre><code>' + escapeHtml(codeBuf.join('\n')) + '</code></pre>';
    }
    closeAll();
    return html;
  }

  function matchLabel(text, labels) {
    for (var i = 0; i < labels.length; i++) {
      if (text.indexOf(labels[i]) >= 0) return labels[i];
    }
    return null;
  }

  /**
   * 按渲染后 HTML 中的 h2 标题切段（供四段式标签定位高亮使用）。
   * @param {string} html render() 输出的 HTML
   * @param {string[]} labels 期望的章节标签（如 ['全称','含义','示例','补充']）
   * @returns {{label:(string|null), html:string}[]} 按 h2 切分的全部段落；label 为 null 表示未命中
   */
  function splitSections(html, labels) {
    var sections = [];
    if (!html || !labels || !labels.length) return sections;
    var re = /<h2[^>]*>([\s\S]*?)<\/h2>/g;
    var matches = [];
    var m;
    while ((m = re.exec(html)) !== null) {
      matches.push({
        start: m.index,
        end: m.index + m[0].length,
        text: m[1].replace(/<[^>]+>/g, '').replace(/&[a-z]+;/gi, ' ').trim()
      });
    }
    if (!matches.length) return sections;
    if (matches[0].start > 0) {
      // 第一个标题前的内容原样保留（不归属任何章节）
      sections.push({ label: null, html: html.slice(0, matches[0].start).trim() });
    }
    for (var i = 0; i < matches.length; i++) {
      var label = matchLabel(matches[i].text, labels);
      var from = matches[i].start;
      var to = (i + 1 < matches.length) ? matches[i + 1].start : html.length;
      sections.push({ label: label, html: html.slice(from, to).trim() });
    }
    return sections;
  }

  var api = { render: render, escapeHtml: escapeHtml, renderInline: renderInline, splitSections: splitSections };
  global.ContextMD = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
