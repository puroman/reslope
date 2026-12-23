const transliteration: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};
const nicknames: Record<string, string[]> = {
  yura: ['iurii', 'yuri', 'yury'], sasha: ['alexander', 'aleksandr'], dima: ['dmitry', 'dmitrii'], misha: ['mikhail'], kolya: ['nikolai'], lena: ['elena'], katya: ['ekaterina'], masha: ['maria'], nastya: ['anastasia'], zhenya: ['evgeny', 'evgenia'], seryozha: ['sergey'], serezha: ['sergey'], lyosha: ['alexey'], lesha: ['alexey'], vova: ['vladimir'], volodya: ['vladimir'], tanya: ['tatiana'], olya: ['olga'], yulya: ['yulia'], yulia: ['yulia'],
};
const groups = [['yu', 'iu', 'ju'], ['ya', 'ia', 'ja'], ['yo', 'io', 'e'], ['kh', 'h'], ['ts', 'tz']];

export function memberSearchVariants(term: string): string[] {
  const input = term.toLowerCase();
  const latin = Array.from(input, c => Object.hasOwn(transliteration, c) ? transliteration[c] : c).join('');
  const variants = new Set<string>([input]);
  if (latin.length >= 2) variants.add(latin);
  for (const name of Object.hasOwn(nicknames, latin) ? nicknames[latin] : []) variants.add(name);
  for (const value of variants) {
    for (const group of groups) {
      for (const spelling of group) {
        const index = value.indexOf(spelling);
        if (index < 0) continue;
        for (const replacement of group) {
          if (variants.size >= 8) return [...variants];
          const next = value.slice(0, index) + replacement + value.slice(index + spelling.length);
          if (next.length >= 2) variants.add(next); // "kh" -> "h" would widen the prefix search.
        }
      }
    }
  }
  return [...variants];
}
