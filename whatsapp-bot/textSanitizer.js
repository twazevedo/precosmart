/**
 * @file textSanitizer.js — Sanitizador Universal de Textos e Preços PreçoSmart
 * @description Decodifica entidades HTML (&#199;, &amp;, etc.), corrige mojibake UTF-8,
 * converte preços no formato "BRL169.90" para "R$ 169,90" e limpa rótulos truncados
 * como "DESCRIÇÃO:Leve..." ou ".COMPOSIÇÃO" nos catálogos AWIN, Shopee e Multimarcas.
 */
'use strict';

const NAMED_ENTITIES = {
  amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ',
  ccedil: '\u00e7', Ccedil: '\u00c7',
  atilde: '\u00e3', Atilde: '\u00c3', otilde: '\u00f5', Otilde: '\u00d5',
  aacute: '\u00e1', Aacute: '\u00c1', eacute: '\u00e9', Eacute: '\u00c9',
  iacute: '\u00ed', Iacute: '\u00cd', oacute: '\u00f3', Oacute: '\u00d3',
  uacute: '\u00fa', Uacute: '\u00da', acirc: '\u00e2', Acirc: '\u00c2',
  ecirc: '\u00ea', Ecirc: '\u00ca', ocirc: '\u00f4', Ocirc: '\u00d4',
  agrave: '\u00e0', Agrave: '\u00c0', uuml: '\u00fc', Uuml: '\u00dc',
  ntilde: '\u00f1', Ntilde: '\u00d1', ordm: '\u00ba', ordf: '\u00aa',
  ndash: '\u2013', mdash: '\u2014', rsquo: '\u2019', lsquo: '\u2018',
  rdquo: '\u201d', ldquo: '\u201c', hellip: '\u2026', reg: '\u00ae',
  trade: '\u2122', copy: '\u00a9'
};

/**
 * Decodifica entidades HTML numéricas/nomeadas, corrige mojibake e pontuação colada.
 * @param {string} str
 * @returns {string}
 */
function cleanText(str) {
  if (!str || typeof str !== 'string') return str;
  let s = str;

  // Corrige eventual mojibake UTF-8 interpretado como Latin-1 (ex: "HigiÃªnica" -> "Higiênica")
  if (/\u00c3[\u0080-\u00bf]/.test(s)) {
    try {
      const fixed = Buffer.from(s, 'latin1').toString('utf8');
      if (!fixed.includes('\ufffd')) s = fixed;
    } catch (_) {}
  }

  // Remove tags HTML residuais
  s = s
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, ' ');

  // Decodifica entidades HTML (2 passadas para casos duplamente escapados como &amp;#199;)
  for (let pass = 0; pass < 2; pass++) {
    if (!/&#\d+;|&#x[0-9a-f]+;|&[a-zA-Z]+;/i.test(s)) break;
    s = s
      .replace(/&#(\d+);/g, (_, dec) => {
        const code = parseInt(dec, 10);
        return code > 0 ? String.fromCodePoint(code) : '';
      })
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
        const code = parseInt(hex, 16);
        return code > 0 ? String.fromCodePoint(code) : '';
      })
      .replace(/&([a-zA-Z]+);/g, (full, name) => (name in NAMED_ENTITIES ? NAMED_ENTITIES[name] : full));
  }

  // Remove prefixo redundante "DESCRIÇÃO:" / "SOBRE O PRODUTO:" no início
  s = s.replace(/^\s*(?:descri[\u00e7c][\u00e3a]o(?:\s+do\s+produto)?|sobre\s+o\s+produto|detalhes\s+do\s+produto|informa[\u00e7c][\u00f5o]es)\s*[:\-–]?\s*/i, '');

  // Remove cabeçalhos soltos truncados no final de descrições cortadas (ex: ".COMPOSIÇÃO", "ESPECIFICAÇÕES")
  s = s.replace(/\s*\.?\s*(?:COMPOSI[\u00c7C][\u00c3A]O|ESPECIFICA[\u00c7C][\u00d5O]ES|CARACTER[\u00cdI]STICAS|DIMENS[\u00d5O]ES|ITENS\s+INCLUSOS|FICHA\s+T[\u00c9E]CNICA|MODO\s+DE\s+USO)\s*[:\-–]?\s*$/i, '.');

  // Garante espaço após dois-pontos ou ponto final quando colado em palavra (ignorando URLs http://)
  s = s.replace(/([A-Za-z\u00c0-\u00ff]):([A-Za-z\u00c0-\u00ff])/g, '$1: $2');
  s = s.replace(/([a-z\u00e0-\u00ff])\.([A-Z\u00c0-\u00dd])/g, '$1. $2');

  // Converte eventual preço inline "BRL169.90" ou "BRL 169,90" dentro do texto
  s = s.replace(/\bBRL\s*(\d+)[.,](\d{2})\b/gi, (_, intPart, decPart) => {
    const num = parseFloat(`${intPart}.${decPart}`);
    return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
  });

  return s.replace(/\s+/g, ' ').trim();
}

const UPPERCASE_PRESERVE = new Set([
  'RGB', 'LED', 'USB', 'USB-C', 'HDMI', 'SSD', 'NVME', 'RAM', 'CPU', 'GPU',
  'TV', '4K', '8K', 'HD', 'FHD', 'UHD', 'QLED', 'OLED', 'IPS', 'VA',
  '5G', '4G', 'NFC', 'GPS', 'WI-FI', 'WIFI', 'BT', 'FPS', 'SPF', 'UVA', 'UVB', 'UV',
  'PU', 'MDF', 'PVC', 'TWS', 'ANC', 'PRO', 'MAX', 'XL', 'XXL', 'GG', 'PP', 'EG', 'XG',
  'G1', 'G2', 'G3', 'G4', 'JBL', 'LG', 'HP', 'AMD', 'RTX', 'GTX', 'PS5', 'PS4',
  'XBOX', 'DJI', 'DTF', 'MLB', 'C&A', 'LEGO', 'JDI', 'M90', 'UV50+', 'LEDs',
  'BIVOLT', '220V', '110V', '127V', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII',
  'KIT', 'DIY', 'APP', 'VIP', 'OEM', 'ABS', 'A4', 'A3', 'P', 'M', 'G'
]);

const PT_LOWERCASE_WORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'com', 'para', 'por', 'sem',
  'no', 'na', 'nos', 'nas', 'a', 'o', 'as', 'os', 'ao', 'aos', 'ou', 'ate', 'até', 'c/', 'p/'
]);

function isMostlyUppercase(str) {
  const letters = (str.match(/[A-Za-z\u00c0-\u00ff]/g) || []);
  if (letters.length < 10) return false;
  const upper = letters.filter((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase()).length;
  return (upper / letters.length) >= 0.72;
}

function smartTitleCaseWord(word, index) {
  if (!word) return word;
  const cleanUpper = word.replace(/^[^A-Za-z0-9\u00c0-\u00ff]+|[^A-Za-z0-9\u00c0-\u00ff+]+$/g, '').toUpperCase();
  if (UPPERCASE_PRESERVE.has(cleanUpper)) {
    return word.toUpperCase();
  }
  // Preserva códigos alfanuméricos de modelo (ex: "S24", "A55", "50DU7700", "LP40", "128GB", "30ml", "70x50cm")
  if (/^\d+(?:gb|tb|mb|hz|khz|w|v|mah)$/i.test(cleanUpper)) {
    return cleanUpper.replace(/MAH$/i, 'mAh').replace(/HZ$/i, 'Hz').replace(/KHZ$/i, 'kHz');
  }
  if (/^\d+(?:ml|l|kg|g|cm|mm|m|pol|x\d+cm?)$/i.test(cleanUpper)) {
    return cleanUpper.toLowerCase();
  }
  if (/^[A-Z]{1,4}\d+[A-Z0-9-]*$/i.test(cleanUpper) && /\d/.test(cleanUpper)) {
    return word.toUpperCase();
  }

  const lower = word.toLowerCase();
  if (index > 0 && PT_LOWERCASE_WORDS.has(lower)) {
    return lower;
  }
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Limpa títulos de produtos para exibição profissional no WhatsApp:
 * - Remove emojis/colchetes de spam SEO de vendedores
 * - Converte títulos gritando em CAIXA ALTA para Title Case natural em PT-BR
 * - Elimina repetição de palavras SEO ("Torneira ... Torneira ...")
 * - Trunca com corte limpo sem quebrar palavras ou deixar preposição pendurada
 * @param {string} title
 * @param {{ maxLength?: number }} [opts]
 * @returns {string}
 */
function cleanProductTitle(title, opts = {}) {
  const maxLength = Number(opts.maxLength) || 95;
  if (!title || typeof title !== 'string') return '';

  let s = cleanText(title);

  // Remove prefixos/blocos promocionais ruidosos tipo "【Envio Já】", "[PROMOÇÃO]", "🔥", "⚡"
  s = s
    .replace(/[\u3010\[][^\]\u3011]{1,28}[\u3011\]]/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/[|•★☆✓✔►▶]+/g, ' ')
    .replace(/\s*[-–—]{2,}\s*/g, ' - ')
    .replace(/!{2,}/g, '!')
    .replace(/\s+/g, ' ')
    .trim();

  // Converte títulos gritando em ALL-CAPS para Title Case natural
  if (isMostlyUppercase(s)) {
    s = s.split(' ').map((w, i) => smartTitleCaseWord(w, i)).join(' ');
  }

  // Remove repetição de palavras longas de spam SEO (ex: "Torneira ... Torneira ...")
  const seenWords = new Set();
  const deduped = [];
  const tokens = s.split(' ');
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const norm = tok
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');

    if (norm.length >= 5 && !/\d/.test(norm) && !PT_LOWERCASE_WORDS.has(norm)) {
      if (seenWords.has(norm)) continue;
      seenWords.add(norm);
    }
    deduped.push(tok);
  }
  s = deduped.join(' ').replace(/\s*([,;:])\s*/g, '$1 ').replace(/\s+/g, ' ').trim();

  // Truncamento limpo respeitando fronteira de palavra e evitando preposição solta no fim
  if (s.length > maxLength) {
    let cut = s.slice(0, maxLength);
    const lastSpace = cut.lastIndexOf(' ');
    if (lastSpace > maxLength * 0.6) {
      cut = cut.slice(0, lastSpace);
    }
    const words = cut.replace(/[\s,\-–—/:;|]+$/, '').split(' ');
    while (words.length > 3 && PT_LOWERCASE_WORDS.has(words[words.length - 1].toLowerCase())) {
      words.pop();
    }
    s = words.join(' ').replace(/[\s,\-–—/:;|]+$/, '').trim();
  }

  return s;
}

const FOREIGN_SCRIPT_REGEX = /[\u0400-\u04ff\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/;
const INCOMPATIBLE_LAYOUT_REGEX = /\b(qwertz|azerty|uk\s+layout|de\s+layout|german\s+layout|fr\s+layout|es\s+layout|us\s+plug|uk\s+plug|eu\s+plug|tomada\s+(?:europeia|americana|inglesa)|plug\s+(?:ue|uk|us))\b/i;
const FOREIGN_PRODUCT_TERMS_REGEX = /\b(tastatur|kabellos|beleuchtet|kopfh[oö]rer|ladeger[aä]t|wasserdicht|edelstahl|f[uü]r\s+damen|f[uü]r\s+herren|mit\s+kabel|schnellladen|clavier\s+sans\s+fil|[eé]couteurs|chargeur\s+rapide|teclado\s+inal[aá]mbrico|auriculares\s+inal[aá]mbricos|env[ií]o\s+gratis|tama[nñ]o\s+grande|sin\s+cables)\b/i;

/**
 * Detecta produtos em idioma estrangeiro (alemão, chinês, cirílico, espanhol/francês puro)
 * ou com layout/tomada incompatíveis com o padrão brasileiro (QWERTZ, AZERTY, EU/UK/US plug).
 * @param {string} text
 * @returns {boolean}
 */
function isForeignOrIncompatibleProduct(text) {
  if (!text || typeof text !== 'string') return false;
  return (
    FOREIGN_SCRIPT_REGEX.test(text) ||
    INCOMPATIBLE_LAYOUT_REGEX.test(text) ||
    FOREIGN_PRODUCT_TERMS_REGEX.test(text)
  );
}

/**
 * Normaliza strings de preço ("BRL169.90", "R$169.90", "169.9") para "R$ 169,90".
 * @param {string|number} val
 * @returns {string|null}
 */
function cleanPrice(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    if (isNaN(val) || val <= 0) return null;
    return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
  }
  const s = cleanText(String(val));
  const m = s.match(/^(?:BRL|R\$)?\s*(\d+(?:\.\d{3})*(?:[.,]\d{1,2})?|\d+)$/i);
  if (m) {
    const raw = m[1];
    if (/^\d+\.\d{1,2}$/.test(raw)) {
      const num = parseFloat(raw);
      return num > 0
        ? num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ')
        : s;
    }
    const normalized = parseFloat(raw.replace(/\./g, '').replace(',', '.'));
    if (!isNaN(normalized) && normalized > 0) {
      return normalized.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
    }
  }
  return s;
}

module.exports = {
  cleanText,
  cleanPrice,
  cleanProductTitle,
  isForeignOrIncompatibleProduct
};
