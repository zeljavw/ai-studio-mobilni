// Čiste funkcije (bez DOM-a): ispis odgovora, čišćenje LaTeXa, zaštita od petlje, slaganje poruka za model.
export const SYSTEM_PROMPT =
  "Ti si koristan pomoćnik. Odgovaraj jasno i točno. " +
  "Piši isključivo standardnim hrvatskim jezikom, ijekavicom, s ispravnim padežima i slaganjem u rodu i broju. " +
  "Ne koristi srpske ni bosanske oblike. Primjerice, piši: ispušni plinovi (ne izduvni gasovi), " +
  "tlak (ne pritisak), zrak (ne vazduh), osovina (ne osa), sustav (ne sistem), točno (ne tačno), " +
  "tisuća (ne hiljada), tjedan (ne sedmica), uvjet (ne uslov), tko (ne ko). " +
  "Koristi uobičajene hrvatske stručne nazive i ne izmišljaj nove. " +
  "Ako korisnik traži prijevod ili odgovor na drugom jeziku, piši na tom jeziku. " +
  "Ne koristi LaTeX niti dolare oko formula: strelicu piši znakom →, a formule običnim tekstom (npr. 5 × 3 = 15). " +
  "Ako nešto ne znaš ili ne piše u zadanom tekstu, reci da ne znaš.";

export const TOOLS = {
  "Prijevod na engleski": "Prevedi sljedeći tekst na engleski. Napiši samo prijevod.",
  "Prijevod na hrvatski": "Prevedi sljedeći tekst na hrvatski. Napiši samo prijevod.",
  "Prijevod na njemački": "Prevedi sljedeći tekst na njemački. Napiši samo prijevod.",
  "Lektura": "Ispravi pravopisne i gramatičke greške u tekstu. Napiši samo ispravljeni tekst.",
  "Poslovni e-mail": "Na temelju sljedećih natuknica napiši kratak i pristojan poslovni e-mail na hrvatskom.",
  "Skrati": "Skrati sljedeći tekst, a zadrži najvažnije. Piši na hrvatskom.",
};

// ---- LaTeX koji model ponekad ispiše ("$\\rightarrow$") pretvara se u obične znakove (isto kao precise.clean_math)
const SYMBOLS = {
  rightarrow: "→", to: "→", longrightarrow: "→", Rightarrow: "⇒", implies: "⇒", leftarrow: "←", leftrightarrow: "↔",
  uparrow: "↑", downarrow: "↓", times: "×", cdot: "·", div: "÷", pm: "±", approx: "≈", neq: "≠", ne: "≠",
  leq: "≤", le: "≤", geq: "≥", ge: "≥", infty: "∞", degree: "°", circ: "°", ldots: "…", dots: "…", cdots: "…",
  propto: "∝", sum: "Σ", checkmark: "✓", alpha: "α", beta: "β", gamma: "γ", delta: "δ", Delta: "Δ", epsilon: "ε",
  eta: "η", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", omega: "ω",
  Omega: "Ω", Sigma: "Σ",
};
const SUP = {"0":"⁰","1":"¹","2":"²","3":"³","4":"⁴","5":"⁵","6":"⁶","7":"⁷","8":"⁸","9":"⁹","+":"⁺","-":"⁻","n":"ⁿ"};
const SUB = {"0":"₀","1":"₁","2":"₂","3":"₃","4":"₄","5":"₅","6":"₆","7":"₇","8":"₈","9":"₉"};
const map = (text, table) => [...text].map(c => table[c] ?? c).join("");
function latex(text) {
  for (let i = 0; i < 3; i++) text = text.replace(/\\(?:text|mathrm|mathbf|textbf|mathit|textit|operatorname)\{([^{}]*)\}/g, "$1");
  for (let i = 0; i < 2; i++) text = text.replace(/\\d?frac\{([^{}]*)\}\{([^{}]*)\}/g, (m, a, b) => /[\s+\-]/.test(a + b) ? `(${a})/(${b})` : `${a}/${b}`);
  text = text.replace(/\\sqrt\{([^{}]*)\}/g, "√($1)");
  text = text.replace(/\\(?:left|right)(?![A-Za-z])/g, "");
  text = text.replace(/\\([A-Za-z]+)/g, (m, name) => SYMBOLS[name] ?? m);
  text = text.replace(/\\[,;:! ]/g, " ").replace(/\\%/g, "%").replace(/\\_/g, "_");
  text = text.replace(/\^\{([0-9+\-n]{1,3})\}|\^([0-9n])/g, (m, a, b) => map(a || b, SUP));
  text = text.replace(/_\{([0-9]{1,3})\}|_([0-9])(?![\p{L}\p{N}_])/gu, (m, a, b) => map(a || b, SUB));
  return text;
}
const BLOCK = /\$\$([\s\S]+?)\$\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|(?<![\\\p{L}\p{N}_$])\$([^$\n]{1,200}?)\$(?![\p{L}\p{N}_$])/gu;
export function cleanMath(text) {
  if (!text.includes("\\") && !text.includes("$")) return text;
  const parts = text.split("```");
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = latex(parts[i].replace(BLOCK, (all, a, b, c, d) => {
      const inner = a ?? b ?? c ?? d;
      if (d !== undefined && !/[\\^_]/.test(inner)) return all;        // npr. "5 $ i 7 $" ostaje, to je novac
      return latex(inner).trim();
    }));
  }
  return parts.join("```");
}

// ---- koliko znakova treba odrezati s kraja ako se model zavrtio u petlji (0 = nema petlje)
export function repeatedTail(text) {
  const tail = text.slice(-1200);
  for (let size = 1; size <= 200; size++) {
    const repeats = Math.max(Math.floor(48 / size) + 1, size < 20 ? 8 : 4);
    const unit = tail.slice(-size);
    if (tail.length < size * repeats || !/\p{L}/u.test(unit) || !tail.endsWith(unit.repeat(repeats))) continue;
    let copies = repeats;
    while (tail.endsWith(unit.repeat(copies + 1)) && (copies + 1) * size <= tail.length) copies++;
    return size * (copies - 1);
  }
  return 0;
}

// Neki modeli (Qwen) mogu ispisati blok razmišljanja; korisnik ga ne treba vidjeti.
export const withoutThinking = text => text.replace(/<think>[\s\S]*?<\/think>\s*/g, "").replace(/^[\s\S]*<\/think>\s*/, "").replace(/<think>[\s\S]*$/, "");

// Poruke za model: sustavska uputa + što više najnovijih poruka dok stane u zadani broj znakova.
export function buildMessages(history, userText, budgetChars) {
  const user = { role: "user", content: userText };
  let room = budgetChars - SYSTEM_PROMPT.length - userText.length;
  if (room < 0) throw new Error("Tekst je predug za model. Skratite ga ili uključite veći model.");
  const kept = [];
  for (let i = history.length - 1; i >= 0; i--) {
    room -= history[i].content.length;
    if (room < 0) break;
    kept.unshift(history[i]);
  }
  while (kept.length && kept[0].role !== "user") kept.shift();
  return [{ role: "system", content: SYSTEM_PROMPT }, ...kept, user];
}

export const titleFrom = text => { const t = text.replace(/\s+/g, " ").trim(); return t.length > 48 ? t.slice(0, 47) + "…" : t; };

// ---- prikaz odgovora (isti kôd kao u računalnoj verziji)
export function esc(s){return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}
function inline(s){
  return s.split(/(`[^`]+`)/).map((part,i)=>{
    if(i%2) return "<code>"+part.slice(1,-1)+"</code>";
    return part.replace(/\*\*([^*]+)\*\*/g,"<b>$1</b>").replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=$|[\s).,;:!?])/g,"$1<i>$2</i>");
  }).join("");
}
function cells(line){return line.trim().replace(/^\|/,"").replace(/\|$/,"").split("|").map(c=>c.trim())}
const isRow=l=>/^\s*\|.*\|\s*$/.test(l), isDivider=l=>/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l)&&l.includes("|");
export function markdown(text){
  return esc(text).split("```").map((part,i)=>{
    if(i%2) return "<pre><code>"+part.replace(/^[\w+-]*\n/,"")+"</code></pre>";
    let out="",list="";
    const close=()=>{if(list){out+="</"+list+">";list=""}};
    const lines=part.split("\n");
    for(let n=0;n<lines.length;n++){
      const line=lines[n];
      let m;
      if(isRow(line)&&n+1<lines.length&&isDivider(lines[n+1])){
        close();
        const head=cells(line);let rows="";n+=2;
        for(;n<lines.length&&isRow(lines[n]);n++) rows+="<tr>"+cells(lines[n]).map(c=>"<td>"+inline(c)+"</td>").join("")+"</tr>";
        n--;
        out+="<table><thead><tr>"+head.map(c=>"<th>"+inline(c)+"</th>").join("")+"</tr></thead><tbody>"+rows+"</tbody></table>";
      }else if((m=line.match(/^\s*([-*•]|\d+\.)\s+(.*)/))&&!/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)){
        const kind=/\d/.test(m[1])?"ol":"ul";
        if(list!==kind){close();out+=kind==="ol"?'<ol start="'+parseInt(m[1])+'">':"<ul>";list=kind}
        out+="<li>"+inline(m[2])+"</li>";
      }else{
        close();
        if((m=line.match(/^#{1,6}\s+(.*)/))) out+="<h3>"+inline(m[1])+"</h3>";
        else if(/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) out+="<hr>";
        else if((m=line.match(/^\s*&gt;\s?(.*)/))) out+="<blockquote>"+inline(m[1])+"</blockquote>";
        else if(line.trim()) out+="<p>"+inline(line)+"</p>";
      }
    }
    close();return out;
  }).join("");
}
