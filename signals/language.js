// Dependency-free language guess from stopword hits and script ranges. Good
// enough to route signals and to tag "multilingual" demand; returns 'und'
// (undetermined) rather than guessing on short or mixed text.

const STOPWORDS = {
  en: 'the and is it to of i you that this not with for my but have when on in a at be so too after since every it\'s does doesn\'t can\'t don\'t i\'m',
  es: 'el la de que y en los no es por para con una las del se lo mi pero cuando funciona',
  fr: 'le la les de et est pas que une pour dans des je ne il avec mais quand fonctionne',
  de: 'der die das und ist nicht ich es mit zu ein eine auf den für aber wenn funktioniert',
  pt: 'o a de que e não é um uma para com os em do da mas quando funciona',
  it: 'il la di che e non è un una per con gli del della ma quando funziona',
  nl: 'de het een en is niet ik van dat op met voor maar als werkt',
};
const SETS = Object.fromEntries(Object.entries(STOPWORDS).map(([k, v]) => [k, new Set(v.split(' '))]));

const SCRIPTS = [
  ['ja', /[\u3040-\u30ff]/g],
  ['zh', /[\u4e00-\u9fff]/g],
  ['ko', /[\uac00-\ud7af]/g],
  ['ru', /[\u0400-\u04ff]/g],
  ['ar', /[\u0600-\u06ff]/g],
  ['hi', /[\u0900-\u097f]/g],
];

export function detectLanguage(text) {
  const s = String(text || '');
  const letters = (s.match(/\p{L}/gu) || []).length;
  if (letters < 8) return 'und';
  for (const [lang, re] of SCRIPTS) {
    if ((s.match(re) || []).length / letters > 0.3) return lang;
  }
  const words = s.toLowerCase().match(/[\p{L}']+/gu) || [];
  if (words.length < 3) return 'und';
  const scores = Object.entries(SETS)
    .map(([lang, set]) => [lang, words.filter((w) => set.has(w)).length])
    .sort((a, b) => b[1] - a[1]);
  const [best, second] = scores;
  if (best[1] < 2 || best[1] === second[1]) return 'und';
  return best[0];
}
