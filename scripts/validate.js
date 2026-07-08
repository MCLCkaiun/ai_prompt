'use strict';

/**
 * data/prompts.json を検証するスクリプト。Node 標準機能のみで動作する(外部パッケージ不要)。
 * GitHub Actions (.github/workflows/validate.yml) から実行される。
 */

const fs = require('fs');
const path = require('path');

const PROMPTS_PATH = path.join(__dirname, '..', 'data', 'prompts.json');
const REQUIRED_FIELDS = ['id', 'title', 'category', 'summary', 'template', 'variables'];
const VALID_VARIABLE_TYPES = ['text', 'textarea'];

const errors = [];
const warnings = [];

function fail(message) {
  errors.push(message);
}

function warn(message) {
  warnings.push(message);
}

let raw;
try {
  raw = fs.readFileSync(PROMPTS_PATH, 'utf8');
} catch (err) {
  console.error(`✗ prompts.json を読み込めませんでした: ${err.message}`);
  process.exit(1);
}

let data;
try {
  data = JSON.parse(raw);
} catch (err) {
  console.error(`✗ prompts.json が正しい JSON としてパースできません: ${err.message}`);
  process.exit(1);
}

const categories = Array.isArray(data.categories) ? data.categories : [];
const prompts = Array.isArray(data.prompts) ? data.prompts : [];

if (categories.length === 0) {
  fail('categories が空、または存在しません。');
}

if (prompts.length === 0) {
  fail('prompts が空、または存在しません。');
}

const seenIds = new Set();

prompts.forEach((prompt, index) => {
  const label = prompt && prompt.id ? prompt.id : `prompts[${index}]`;

  REQUIRED_FIELDS.forEach((field) => {
    if (prompt[field] === undefined || prompt[field] === null || prompt[field] === '') {
      fail(`必須フィールド不足: "${label}" に "${field}" がありません。`);
    }
  });

  if (prompt.id) {
    if (seenIds.has(prompt.id)) {
      fail(`id の重複: "${prompt.id}" が複数回登場しています。`);
    }
    seenIds.add(prompt.id);
  }

  if (prompt.category && !categories.includes(prompt.category)) {
    fail(`不正な category: "${label}" の category "${prompt.category}" は categories リストに存在しません。`);
  }

  const variables = Array.isArray(prompt.variables) ? prompt.variables : [];
  const variableKeys = new Set();

  variables.forEach((v) => {
    if (!v || !v.key) {
      fail(`variables の不備: "${label}" に key を持たない要素があります。`);
      return;
    }
    variableKeys.add(v.key);
    if (!v.label) {
      fail(`variables の不備: "${label}" の variable "${v.key}" に label がありません。`);
    }
    if (!VALID_VARIABLE_TYPES.includes(v.type)) {
      fail(`不正な variable type: "${label}" の variable "${v.key}" の type "${v.type}" は text/textarea のいずれかである必要があります。`);
    }
  });

  const template = typeof prompt.template === 'string' ? prompt.template : '';
  const templateKeys = new Set();
  const matches = template.matchAll(/\{\{([^}]+)\}\}/g);
  for (const m of matches) {
    templateKeys.add(m[1]);
  }

  templateKeys.forEach((key) => {
    if (!variableKeys.has(key)) {
      fail(`未定義の変数: "${label}" の template 内 "{{${key}}}" が variables に定義されていません。`);
    }
  });

  variableKeys.forEach((key) => {
    if (!templateKeys.has(key)) {
      warn(`未使用の変数: "${label}" の variable "${key}" は template 内で使用されていません。`);
    }
  });
});

if (warnings.length > 0) {
  console.warn(`prompts.json の検証で ${warnings.length} 件の警告があります:\n`);
  warnings.forEach((w) => console.warn(`  ⚠ ${w}`));
  console.warn('');
}

if (errors.length > 0) {
  console.error(`prompts.json の検証に失敗しました (${errors.length} 件のエラー):\n`);
  errors.forEach((e) => console.error(`  ✗ ${e}`));
  process.exit(1);
}

console.log(`✓ prompts.json の検証に成功しました (${prompts.length} 件のプロンプト, ${categories.length} カテゴリ)。`);
process.exit(0);
