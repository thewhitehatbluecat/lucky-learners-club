import { isMathHeavyContext } from "./math-format.ts";

export type TopicLensId =
  | "auto"
  | "math_physics"
  | "tech_cyber"
  | "project_ops"
  | "study_general";

export interface TopicLensOption {
  id: TopicLensId;
  label: string;
  shortLabel: string;
  description: string;
}

export const TOPIC_LENS_OPTIONS: readonly TopicLensOption[] = Object.freeze([
  {
    id: "auto",
    label: "Auto (Smart Topic)",
    shortLabel: "Auto",
    description: "Automatically adapts formatting & teaching style to your notebook and question.",
  },
  {
    id: "math_physics",
    label: "Math & Physics",
    shortLabel: "Math/Physics",
    description: "LaTeX equations, variable tables, step-by-step derivations, units & sanity checks.",
  },
  {
    id: "tech_cyber",
    label: "Tech, Linux & Cyber",
    shortLabel: "Tech/Cyber",
    description: "CLI commands, protocol layers, exam objectives, architecture & defense tradeoffs.",
  },
  {
    id: "project_ops",
    label: "Projects & Actionable",
    shortLabel: "Projects",
    description: "Non-academic execution: decisions, owners, checklists, risks & next milestones.",
  },
  {
    id: "study_general",
    label: "Deep Study & Feynman",
    shortLabel: "Study",
    description: "Plain-language intuition, analogies, structured takeaways & active-recall checks.",
  },
]);

const TECH_CYBER_RE =
  /\b(linux|bash|shell|cli|ssh|firewall|ufw|iptables|nmap|metasploit|kali|network|networking|tcp|udp|ip|ipv4|ipv6|subnet|cidr|vlan|ospf|bgp|dns|dhcp|http|https|tls|ssl|pki|cert|comptia|cysa|security\+|network\+|pentest\+|a\+|ccna|siem|soc|malware|reverse\s+engineering|exploit|vulnerability|hardening|kernel|systemd|docker|kubernetes|raspberry\s+pi|gpio|python|sql|api)\b/i;

const PROJECT_OPS_RE =
  /\b(meeting|meetings|action\s+item|action\s+items|actionable|roadmap|milestone|milestones|deliverable|deliverables|stakeholder|timeline|deadline|sprint|blocker|blockers|risk|risks|decision|decisions|owner|owners|follow[- ]?up|proposal|brief|project\s+plan|agenda|recap|non-academic|client|launch|budget|workflow|checklist)\b/i;

export function resolveEffectiveTopicLens(params: {
  requested?: TopicLensId | string | null;
  prompt: string;
  notebookName?: string;
  sourceTitles?: string[];
  noteTitles?: string[];
}): Exclude<TopicLensId, "auto"> {
  const req = String(params.requested || "auto").trim() as TopicLensId;
  if (
    req === "math_physics" ||
    req === "tech_cyber" ||
    req === "project_ops" ||
    req === "study_general"
  ) {
    return req;
  }

  const prompt = params.prompt || "";
  const nb = params.notebookName || "";
  const titles = [...(params.sourceTitles || []), ...(params.noteTitles || [])].join(" ");

  if (PROJECT_OPS_RE.test(prompt) || /\b(project|work|meeting|business|ops|client)\b/i.test(nb)) {
    return "project_ops";
  }
  if (isMathHeavyContext(prompt, nb, titles)) {
    return "math_physics";
  }
  if (TECH_CYBER_RE.test(prompt) || TECH_CYBER_RE.test(nb)) {
    return "tech_cyber";
  }
  return "study_general";
}

export function buildTopicLensInstruction(lens: Exclude<TopicLensId, "auto">): string {
  if (lens === "math_physics") {
    return [
      "TOPIC SPECIALIZATION: MATHEMATICS, PHYSICS & QUANTITATIVE REASONING.",
      "MATHEMATICAL FORMATTING RULES (CRITICAL):",
      "- Always typeset equations, formulas, variables, fractions, exponents, roots, Greek symbols, and algebraic steps using clean LaTeX math.",
      "- Use `$...$` for inline math (e.g. $f = \\frac{1}{T}$, $X_L = 2\\pi f L$, $\\Omega$, $\\theta$) and `$$...$$` on its own blank-line-separated block for key formulas and step-by-step derivations.",
      "- NEVER put mathematical formulas inside fenced code blocks or write raw ASCII fractions like `1 / (2 * pi * f * C)` when LaTeX `$$X_C = \\frac{1}{2\\pi f C}$$` is clearer.",
      "- For every formula or calculation, follow this clean textbook structure when appropriate:",
      "  1. **Core Formula** (centered `$$...$$` block) + concise variable legend with units (table or bullets).",
      "  2. **Step-by-Step Solution** (Given → Substitute → Simplify line by line).",
      "  3. **Final Answer** clearly highlighted with units + a 1-sentence physical/intuitive sanity check.",
      "- Escape literal dollar prices as `\\$100` so currency is never confused with math.",
    ].join("\n");
  }

  if (lens === "tech_cyber") {
    return [
      "TOPIC SPECIALIZATION: TECHNICAL, CYBERSECURITY, NETWORKING & LINUX.",
      "- Lead with the crisp mental model or architectural answer, then show exact commands, ports, protocols, or config snippets in properly tagged fenced code blocks (e.g. ```bash).",
      "- Highlight exam-critical distinctions, security tradeoffs, and common failure modes in scannable Markdown tables or bullet lists.",
      "- If binary/subnet/bit-rate/math calculations appear, format those formulas cleanly with LaTeX (`$...$` / `$$...$$`).",
    ].join("\n");
  }

  if (lens === "project_ops") {
    return [
      "TOPIC SPECIALIZATION: NON-ACADEMIC PROJECTS, MEETINGS & ACTIONABLE EXECUTION.",
      "- Optimize for clarity, speed, and immediate execution rather than textbook prose.",
      "- Organize actionable responses with crisp sections such as **Executive Summary**, **Key Decisions**, **Action Items** (using Markdown checkboxes `- [ ] **Owner / Role:** Concrete next action — Target`), **Risks / Blockers**, and **Next Steps**.",
      "- Preserve concrete dates, owners, deliverables, and constraints from the user's meeting notes and documents without inventing commitments.",
    ].join("\n");
  }

  return [
    "TOPIC SPECIALIZATION: ACTIVE LEARNING & CONCEPT SYNTHESIS.",
    "- Connect ideas across the user's books AND personal notes whenever both are available, pointing out where notes build on or reinforce book concepts.",
    "- Use clear plain-language explanations, memorable analogies, scannable headings, and a brief 1–2 line active-recall takeaway at the end when helpful.",
    "- Whenever any mathematical formula or quantitative relationship appears, typeset it cleanly with LaTeX (`$...$` inline and `$$...$$` display).",
  ].join("\n");
}
