/**
 * Mathematical Markdown pre-processing and detection utilities.
 * Pure TypeScript with zero Node dependencies (safe for both server and client).
 */

/**
 * Normalizes standard LaTeX math delimiters (`\[...\]` and `\(...\)`) into
 * remark-math compatible `$$...$$` and `$...$` blocks while leaving fenced code
 * blocks, inline code spans, and literal currency figures (`$100`, `$4.50`) untouched.
 */
export function normalizeMathMarkdown(raw: string): string {
  if (!raw) return "";

  // Split by fenced code blocks first so code is never mutated
  const fenceRegex = /(```[\s\S]*?```|~~~[\s\S]*?~~~)/g;
  const parts = raw.split(fenceRegex);

  return parts
    .map((segment, idx) => {
      // Odd indices are fenced code blocks
      if (idx % 2 === 1) return segment;
      return normalizeInlineCodeSafe(segment);
    })
    .join("");
}

function normalizeInlineCodeSafe(text: string): string {
  // Preserve inline code spans (`...`) verbatim
  const inlineCodeRegex = /(`+[^`]*`+)/g;
  const segments = text.split(inlineCodeRegex);

  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return transformMathDelimiters(seg);
    })
    .join("");
}

function transformMathDelimiters(text: string): string {
  let out = text;

  // 1. Display math: \[ ... \]  ->  \n$$\n...\n$$\n
  out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_match, expr: string) => {
    const clean = expr.trim();
    if (!clean) return "";
    return `\n$$\n${clean}\n$$\n`;
  });

  // 2. Inline math: \( ... \)  ->  $...$
  out = out.replace(/\\\((.+?)\\\)/g, (_match, expr: string) => {
    const clean = expr.trim();
    if (!clean) return "";
    return `$${clean}$`;
  });

  // 3. Protect standalone currency amounts like "$100" or "$24.99" when not inside $$...$$
  // so two prices in the same paragraph don't accidentally parse as an inline math span.
  // Only escape $ when immediately followed by digits + optional decimals/commas/K/M/B and a
  // space/punctuation/end-of-line (NOT math operators like =, +, -, *, /, ^, _, \).
  out = out.replace(
    /(^|[\s([{"'])(\$)(?=\d[\d,]*(?:\.\d+)?(?:[KMBkmb])?(?=[\s.,;:!?)}\]'"]|$))/gm,
    (_m, lead: string) => `${lead}\\$`
  );

  return out;
}

const MATH_SIGNAL_RE =
  /\b(math|mathematics|algebra|calculus|geometry|trigonometry|trig|equation|equations|formula|formulas|derive|derivation|solve\s+for|calculate|compute|integral|derivative|differentiate|matrix|matrices|vector|vectors|eigenvalue|probability|statistics|variance|standard\s+deviation|quadratic|polynomial|logarithm|exponent|fraction|fractions|ratio|ratios|percent|percentage|physics|kinematics|velocity|acceleration|momentum|torque|ohm'?s?\s+law|voltage|current|resistance|reactance|impedance|capacitance|inductance|transformer|frequency|wavelength|thermodynamics|circuit|circuits|asvab\s+(?:arithmetic|math|electronics)|arithmetic\s+reasoning|stoichiometry|molarity)\b/i;

const MATH_NOTATION_RE =
  /(?:\\frac|\\sqrt|\\sum|\\int|\\pi|\\theta|\\omega|\\Omega|\$\$|\\\[|\\\(|\b[a-zA-Z]\s*=\s*[-+]?(?:\d|[a-zA-Z])\s*[/*+\-^])/;

/**
 * Returns true if the prompt or notebook/context strongly involves mathematics,
 * physics, electrical formulas, or quantitative problem-solving.
 */
export function isMathHeavyContext(prompt: string, notebookName = "", extraHint = ""): boolean {
  const combined = `${prompt}\n${notebookName}\n${extraHint}`;
  return MATH_SIGNAL_RE.test(combined) || MATH_NOTATION_RE.test(prompt);
}
