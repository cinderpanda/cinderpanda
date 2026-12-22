// Works out how much thought a message deserves, for the automatic thinking mode. It looks at the
// words only and asks no model, so it costs nothing. A wrong guess corrects itself: a task that
// turns out to be harder is moved up while it runs (see Gloss 1).
import { offered, fitDepth, type Depth, type Effort } from '../shared/thinking.ts';

const CHAT = /^\W*(hi|hello|hey|thanks?|thank you|ok(ay)?|cool|great|nice|good (morning|evening|night)|bye|cześć|hej|dzięki|dziękuję|hallo|danke|salut|bonjour|merci|hola|gracias|olá|obrigad[oa]|ciao|grazie|hoi|bedankt)\b[\s\S]{0,25}$/i;
const GO_ON = /^\W*(yes|yep|sure|ok(ay)?|go( on| ahead)?|continue|do it|keep going|next|try again|again|tak|dalej|zrób to|kontynuuj|jeszcze raz|ja|weiter|mach( es| das)?|oui|continue[rz]?|vas-y|sí|si|sigue|hazlo|continúa|sim|vai|avanti|continua|doe het|ga door|はい|続けて|是|继续|네|계속)[\s\S]{0,30}$/i;
// Work on something, as opposed to a question.
const WORK = /\b(fix|edit|improve|writ(e|ing)|creat|build|implement|debug|script|code|program|function|add|chang|updat|install|set up|configur|popraw|napraw|zmie[nń]|stw[oó]rz|napisz|dodaj|ulepsz|skrypt|kod|behebe|verbesser|schreib|erstell|ändere|baue|corrige|améliore|écri[st]|crée|ajoute|arregl|mejora|escrib|crea|añad|melhor|escrev|adicion|migliora|scriv|aggiung|verbeter|schrijf|maak)/i;
const TROUBLE = /\b(bugs?|debug|error|crash|broken|fails?|failing|doesn'?t work|not working|won'?t|wrong|błąd|błęd|nie działa|fehler|geht nicht|funktioniert nicht|erreur|ne marche pas|no funciona|não funciona|erro|errore|non funziona|fout|werkt niet)|バグ|エラー|错误|不工作|오류|버그/i;
const HARD = [
  /\b(architect|from scratch|whole (project|codebase|system|app)|entire (project|codebase|system|app)|end.to.end|architektur|od zera|cały (projekt|system)|von grund auf|desde cero|de zéro|do zero|da zero)/i,
  /\b(refactor|rewrite|re-?design|migrat|restructur|przepisz|przebuduj|umstrukturier|refactori[sz])/i,
  /\b(race condition|deadlock|memory leak|concurren|distributed|algorithm|optimi[sz]e|performance|security (audit|review)|vulnerab|algorytm|wydajno|sicherheit|algorithme|rendimiento)/i,
  /\b(prove|proof|theorem|derive|equation|integral|udowodnij|beweis|démontre|demuestra)\b/i,
  /\b(research|investigat|in depth|thorough|compare|trade-?offs?|pros and cons|strategy|zbadaj|porównaj|dokładnie|vergleich|gründlich|recherche|compar[ae]|approfondi|investiga)/i,
  /\b(design|plan)\b.{0,40}\b(system|game|app|database|api|engine|framework|project)/i,
];
const SMALL = /\b(rename|typo|spelling|one line|one word|just (change|add|remove|make)|only (change|add|remove)|simple|quick(ly)?|small|short|literówk|szybko|prost[aey]|kurz|einfach|schnell|rapide|simple(ment)?|rápid|sencill|veloce|semplice|snel)\b/i;

export interface Before { depth?: Depth; work?: Depth } // the task before this one
export function gauge(text: string, { files = 0, before }: { files?: number; before?: Before } = {}): Depth {
  const plain = text.replace(/```[\s\S]*?(```|$)/g, ' ').trim();
  const words = plain.split(/\s+/).filter(Boolean).length;
  if (before && words <= 8 && GO_ON.test(plain)) return before.work ?? before.depth ?? 'medium';
  if (!files && plain === text.trim() && CHAT.test(plain)) return 'none';
  const items = (plain.match(/^\s*([-*•]|\d+[.)])\s+\S/gm) ?? []).length;
  const hard = HARD.filter((h) => h.test(plain)).length;
  const trouble = TROUBLE.test(plain);
  let score = Math.min(hard * 1.5, 4) + (items >= 6 ? 2 : items >= 3 ? 1 : 0) + (words > 250 ? 1 : 0) + (words > 700 ? 1 : 0);
  if (trouble || (WORK.test(plain) && words > 12)) score += 1;
  if (files || plain !== text.trim()) score += 0.5; // there is code or a text to go through
  if (SMALL.test(plain) && words < 40) score -= 1;
  return score >= 3 ? 'high' : score >= 1 ? 'medium' : 'simple';
}

// The mode a model really has for that. One that only knows on and off doesn't need to think about
// a simple request.
export function fitAuto(depth: Depth, supported: Effort[] = []): Depth {
  const have = offered(supported).map((o) => o.depth);
  return depth === 'simple' && !have.includes('simple') && have.includes('none') ? 'none' : fitDepth(depth, supported);
}
