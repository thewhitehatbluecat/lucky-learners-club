export function normalizeReaderText(value: string) {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface BrowserVoiceLike {
  name: string;
  voiceURI: string;
  lang: string;
  localService?: boolean;
}

const NOVELTY_OR_UNRELIABLE_VOICE_RE =
  /^(albert|bad news|bahh|bells|boing|bubbles|cellos|eddy|flo|fred|good news|grandma|grandpa|jester|junior|kathy|organ|ralph|reed|rocko|sandy|shelley|superstar|trinoids|whisper|wobble|zarvox)\b/i;

export const BROKEN_BROWSER_VOICES_KEY = "llc.reader.brokenBrowserVoices.v2";

/** voiceURI distinguishes same-named voices for different languages or engines. */
export function getBrowserVoiceId(voice: BrowserVoiceLike): string {
  return voice.voiceURI.trim() || voice.name;
}

export function findBrowserVoice<T extends BrowserVoiceLike>(
  voices: readonly T[],
  idOrLegacyName: string
): T | null {
  const id = idOrLegacyName.trim();
  return (
    voices.find((voice) => getBrowserVoiceId(voice) === id) ||
    // Preferences saved by older versions contained only the display name.
    voices.find((voice) => voice.name === id) ||
    null
  );
}

export function getBrokenBrowserVoiceIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const saved: unknown = JSON.parse(
      window.localStorage.getItem(BROKEN_BROWSER_VOICES_KEY) || "[]"
    );
    return Array.isArray(saved)
      ? saved.filter((value): value is string => typeof value === "string")
      : [];
  } catch {
    return [];
  }
}

function browserVoiceQualityRank(voice: BrowserVoiceLike): number {
  const uri = (voice.voiceURI || "").toLowerCase();
  if (uri.includes(".premium.")) return 4;
  if (uri.includes(".enhanced.")) return 3;
  if (uri.includes(".compact.")) return 2;
  if (uri.includes(".super-compact.")) return 0;
  return 1;
}

export function listWorkingBrowserVoices<T extends BrowserVoiceLike>(
  voices: readonly T[],
  brokenVoiceIds: readonly string[] = getBrokenBrowserVoiceIds()
): T[] {
  const broken = new Set(brokenVoiceIds);
  const seenIds = new Set<string>();
  const bestByNameLang = new Map<string, T>();
  const orderKeys: string[] = [];

  for (const voice of voices) {
    const id = getBrowserVoiceId(voice);
    if (
      !/^(en|zh)\b/i.test(voice.lang) ||
      voice.localService === false ||
      NOVELTY_OR_UNRELIABLE_VOICE_RE.test(voice.name.trim()) ||
      broken.has(id) ||
      seenIds.has(id)
    ) {
      continue;
    }
    seenIds.add(id);

    const groupKey = `${voice.name.trim().toLowerCase()}|${voice.lang.trim().toLowerCase()}`;
    const existing = bestByNameLang.get(groupKey);
    if (!existing) {
      bestByNameLang.set(groupKey, voice);
      orderKeys.push(groupKey);
    } else if (browserVoiceQualityRank(voice) > browserVoiceQualityRank(existing)) {
      bestByNameLang.set(groupKey, voice);
    }
  }

  return orderKeys.map((k) => bestByNameLang.get(k)!);
}

/** Permanently hide a voice after a real playback error or startup watchdog timeout. */
export function markBrowserVoiceBroken(voice: BrowserVoiceLike): void {
  if (typeof window === "undefined") return;
  const id = getBrowserVoiceId(voice);
  const broken = new Set(getBrokenBrowserVoiceIds());
  broken.add(id);
  try {
    window.localStorage.setItem(BROKEN_BROWSER_VOICES_KEY, JSON.stringify([...broken]));
  } catch {
    // The in-memory removal event still protects the current session.
  }
  window.dispatchEvent(
    new CustomEvent("llc:tts-voice-removed", { detail: { id, name: voice.name } })
  );
}

export function splitTextForSpeech(value: string, maxLength = 240) {
  const text = normalizeReaderText(value);
  if (!text) return [];

  const sentences = text.match(/[^.!?\n]+(?:[.!?]+|\n+|$)/g) || [text];
  const chunks: string[] = [];
  let current = "";

  const pushCurrent = () => {
    const cleaned = current.trim();
    if (cleaned) chunks.push(cleaned);
    current = "";
  };

  for (const sentence of sentences) {
    const cleaned = sentence.replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    if (`${current} ${cleaned}`.trim().length <= maxLength) {
      current = `${current} ${cleaned}`.trim();
      continue;
    }
    pushCurrent();
    if (cleaned.length <= maxLength) {
      current = cleaned;
      continue;
    }
    const words = cleaned.split(" ");
    for (const word of words) {
      if (word.length > maxLength) {
        pushCurrent();
        for (let offset = 0; offset < word.length; offset += maxLength) {
          chunks.push(word.slice(offset, offset + maxLength));
        }
        continue;
      }
      if (`${current} ${word}`.trim().length > maxLength) pushCurrent();
      current = `${current} ${word}`.trim();
    }
  }
  pushCurrent();
  return chunks;
}

const TECH_ACRONYMS = new Set([
  "ABAC",
  "ACL",
  "AES",
  "AI",
  "AP",
  "API",
  "APT",
  "ARP",
  "ASCII",
  "ASLR",
  "AV",
  "AWS",
  "BCP",
  "BEC",
  "BGP",
  "BIA",
  "BIOS",
  "BPDU",
  "BSSID",
  "BTRFS",
  "CA",
  "CASB",
  "CCIE",
  "CCMP",
  "CCNA",
  "CDP",
  "CEH",
  "CICD",
  "CIDR",
  "CIFS",
  "CIS",
  "CISA",
  "CISM",
  "CISSP",
  "CLI",
  "CORS",
  "CPU",
  "CRL",
  "CSIRT",
  "CSR",
  "CSRF",
  "CSS",
  "CSV",
  "CVE",
  "CVSS",
  "CWE",
  "CYSA",
  "DAC",
  "DB",
  "DDOS",
  "DDoS",
  "DEP",
  "DER",
  "DHCP",
  "DKIM",
  "DLL",
  "DLP",
  "DMARC",
  "DMVPN",
  "DNS",
  "DNSSEC",
  "DOM",
  "DRP",
  "DTP",
  "EAT",
  "ECDSA",
  "EDR",
  "EIGRP",
  "ELF",
  "EOF",
  "EPSS",
  "ESXI",
  "ESSID",
  "EXFAT",
  "FEDRAMP",
  "FERPA",
  "FIDO",
  "FIM",
  "FIPS",
  "FISMA",
  "FTP",
  "FTPS",
  "GCMP",
  "GCP",
  "GDPR",
  "GID",
  "GLBA",
  "GLBP",
  "GPIO",
  "GPU",
  "GRE",
  "GRPC",
  "GSEC",
  "GUI",
  "GUID",
  "HDD",
  "HDMI",
  "HIDS",
  "HIPAA",
  "HIPS",
  "HMAC",
  "HOTP",
  "HSM",
  "HSRP",
  "HTML",
  "HTTP",
  "HTTPS",
  "IAM",
  "IANA",
  "IAT",
  "ICANN",
  "ICMP",
  "IDE",
  "IDOR",
  "IDS",
  "IEC",
  "IEEE",
  "IETF",
  "IGMP",
  "IMAP",
  "IMAPS",
  "IO",
  "IOA",
  "IOC",
  "IOT",
  "IP",
  "IPS",
  "IPSEC",
  "IPV4",
  "IPV6",
  "IR",
  "ISBN",
  "ISCSI",
  "ISO",
  "ISP",
  "JSON",
  "JWT",
  "KEV",
  "KMS",
  "KVM",
  "L2TP",
  "LACP",
  "LAN",
  "LDAP",
  "LDAPS",
  "LFI",
  "LLDP",
  "LLM",
  "LPE",
  "LVM",
  "MAC",
  "MDM",
  "MDR",
  "MFA",
  "MITM",
  "MITRE",
  "ML",
  "MLX",
  "MPLS",
  "MSTP",
  "MTBF",
  "MTTF",
  "MTTR",
  "MTU",
  "NAT",
  "NDP",
  "NFS",
  "NGAV",
  "NIC",
  "NIDS",
  "NIPS",
  "NIST",
  "NMAP",
  "NPU",
  "NSA",
  "NTFS",
  "NTP",
  "NVME",
  "OAUTH",
  "OCSP",
  "OIDC",
  "ORM",
  "OS",
  "OSCP",
  "OSI",
  "OSINT",
  "OSPF",
  "OTP",
  "OUI",
  "OWASP",
  "PAGP",
  "PAM",
  "PAT",
  "PCI",
  "PDF",
  "PEAP",
  "PEM",
  "PID",
  "PII",
  "PKCS",
  "PKI",
  "PNG",
  "POE",
  "POP",
  "POSIX",
  "PPTP",
  "PVST",
  "PWA",
  "PWM",
  "QEMU",
  "QSFP",
  "QUIC",
  "RADIUS",
  "RAID",
  "RAM",
  "RARP",
  "RAT",
  "RBAC",
  "RCE",
  "RDP",
  "REST",
  "RFC",
  "RFI",
  "RGB",
  "ROM",
  "RPC",
  "RPO",
  "RPVST",
  "RSA",
  "RSTP",
  "RTO",
  "SAML",
  "SASE",
  "SATA",
  "SCADA",
  "SCP",
  "SCSI",
  "SCTP",
  "SDK",
  "SDWAN",
  "SFP",
  "SFTP",
  "SHA",
  "SIEM",
  "SIGMA",
  "SLA",
  "SLAAC",
  "SLI",
  "SLO",
  "SMB",
  "SMS",
  "SMTP",
  "SMTPS",
  "SNMP",
  "SOAR",
  "SOC",
  "SPA",
  "SPF",
  "SPI",
  "SQL",
  "SQLI",
  "SSD",
  "SSH",
  "SSID",
  "SSL",
  "SSO",
  "SSRF",
  "STIX",
  "STP",
  "SVG",
  "SYSLOG",
  "TACACS",
  "TAXII",
  "TCP",
  "TFTP",
  "TKIP",
  "TLS",
  "TOML",
  "TOTP",
  "TPM",
  "TTL",
  "TTLS",
  "TTP",
  "TTS",
  "TTY",
  "UART",
  "UDP",
  "UEFI",
  "UFW",
  "UI",
  "UID",
  "UPX",
  "URL",
  "URLS",
  "USB",
  "UTF",
  "UUID",
  "UX",
  "VLAN",
  "VLANS",
  "VLSM",
  "VM",
  "VPC",
  "VPN",
  "VRAM",
  "VRRP",
  "VTP",
  "VXLAN",
  "WAF",
  "WAN",
  "WCAG",
  "WEBAUTHN",
  "WIFI",
  "WPA",
  "XDR",
  "XML",
  "XSS",
  "XXE",
  "YAML",
  "YARA",
  "ZFS",
  "ZSH",
  "ZTA",
  "ZTNA",
]);

const HEADER_LOWER_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
  "vs",
  "with",
]);

function formatCapsWord(word: string, indexInHeader: number): string {
  if (TECH_ACRONYMS.has(word)) return word;
  // Preserve short Roman numerals (I, II, III, IV, VI, VII, VIII, IX, XI, XII)
  if (/^(?:I{1,3}|IV|VI{0,3}|IX|XI{0,2})$/.test(word)) return word;
  // Preserve consonant-only or alphanumeric acronyms (e.g. RSTP, BPDU, VLSM, NTFS, IPV4, WPA3)
  if (/\d/.test(word) || (word.length >= 2 && word.length <= 6 && !/[AEIOUY]/.test(word))) {
    return word;
  }
  const lower = word.toLowerCase();
  if (indexInHeader > 0 && HEADER_LOWER_STOPWORDS.has(lower)) {
    return lower;
  }
  return word.charAt(0) + lower.slice(1);
}

/**
 * Convert LaTeX math expressions (`$$...$$`, `$...$`, `\[...\]`, `\(...\)`) into
 * clear spoken English so Read Aloud reads formulas naturally instead of spelling
 * out backslashes and braces.
 */
export function mathLatexToSpokenText(expr: string): string {
  let m = String(expr || "").trim();
  if (!m) return "";

  // Strip display sizing / formatting commands
  m = m
    .replace(/\\(?:displaystyle|textstyle|left|right|big|Big|bigg|Bigg)\b/g, "")
    .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|boxed)\{([^{}]+)\}/g, "$1")
    .replace(/\\(?:quad|qquad|,|;|!)\b/g, " ")
    .replace(/\\\\/g, ", ");

  // Iteratively expand nested \frac{a}{b} and \sqrt{x}
  for (let pass = 0; pass < 3; pass++) {
    m = m.replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, " $1 over $2 ");
    m = m.replace(/\\sqrt\[([^\]]+)\]\{([^{}]+)\}/g, " $1 root of $2 ");
    m = m.replace(/\\sqrt\{([^{}]+)\}/g, " square root of $1 ");
  }

  // Greek letters & common mathematical symbols
  const symbolMap: Array<[RegExp, string]> = [
    [/\\pi\b/g, " pi "],
    [/\\theta\b/g, " theta "],
    [/\\omega\b/g, " omega "],
    [/\\Omega\b/g, " ohms "],
    [/\\Delta\b/g, " delta "],
    [/\\delta\b/g, " delta "],
    [/\\mu\b/g, " micro "],
    [/\\lambda\b/g, " lambda "],
    [/\\sigma\b/g, " sigma "],
    [/\\Sigma\b/g, " sum "],
    [/\\alpha\b/g, " alpha "],
    [/\\beta\b/g, " beta "],
    [/\\gamma\b/g, " gamma "],
    [/\\phi\b/g, " phi "],
    [/\\rho\b/g, " rho "],
    [/\\infty\b/g, " infinity "],
    [/\\times\b/g, " times "],
    [/\\cdot\b/g, " times "],
    [/\\div\b/g, " divided by "],
    [/\\pm\b/g, " plus or minus "],
    [/\\approx\b/g, " approximately equals "],
    [/\\neq\b/g, " does not equal "],
    [/\\leq?\b/g, " less than or equal to "],
    [/\\geq?\b/g, " greater than or equal to "],
    [/\\to\b|\\rightarrow\b/g, " approaches "],
    [/\\implies\b|\\Rightarrow\b/g, " implies "],
    [/\\sum\b/g, " sum of "],
    [/\\int\b/g, " integral of "],
    [/\\sin\b/g, " sine "],
    [/\\cos\b/g, " cosine "],
    [/\\tan\b/g, " tangent "],
    [/\\log\b/g, " log "],
    [/\\ln\b/g, " natural log "],
    [/\\degree\b|\^\\circ/g, " degrees "],
  ];
  for (const [re, spoken] of symbolMap) {
    m = m.replace(re, spoken);
  }

  // Exponents & subscripts
  m = m
    .replace(/\^\{2\}|\^2\b/g, " squared ")
    .replace(/\^\{3\}|\^3\b/g, " cubed ")
    .replace(/\^\{([^{}]+)\}/g, " to the power of $1 ")
    .replace(/\^([A-Za-z0-9-]+)/g, " to the power of $1 ")
    .replace(/_\{([^{}]+)\}/g, " sub $1 ")
    .replace(/_([A-Za-z0-9]+)/g, " sub $1 ")
    .replace(/=/g, " equals ")
    .replace(/≈/g, " approximately equals ")
    .replace(/×/g, " times ")
    .replace(/÷/g, " divided by ")
    .replace(/±/g, " plus or minus ")
    .replace(/Ω/g, " ohms ")
    .replace(/π/g, " pi ")
    .replace(/\\([a-zA-Z]+)/g, " $1 ")
    .replace(/[{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return m;
}

/**
 * Sanitize AI Markdown responses, Notes, and extracted PDF text before sending
 * to neural TTS (Qwen3-TTS) so formatting symbols, citation tags, broken PDF
 * hyphenations, ALL-CAPS screaming headers, and TOC dot-leaders never cause
 * garbled, laughing, or runaway audio.
 */
export function cleanTextForTts(raw: string): string {
  if (!raw) return "";

  let s = raw
    // Normalize common PDF Unicode ligatures, smart quotes, trademark/copyright glyphs, and invisible chars
    .replace(/ﬁ/g, "fi")
    .replace(/ﬂ/g, "fl")
    .replace(/ﬀ/g, "ff")
    .replace(/ﬃ/g, "ffi")
    .replace(/ﬄ/g, "ffl")
    .replace(/ﬅ/g, "st")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[®™©]/g, "")
    .replace(/[\u00ad\u200b\u200c\u200d\ufeff]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n");

  // Strip fenced code block markers (keep concise inner text)
  s = s.replace(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g, (_m, inner: string) => {
    const trimmed = inner.replace(/\s+/g, " ").trim();
    if (!trimmed) return "";
    return trimmed.length > 220 ? `${trimmed.slice(0, 220)}.` : `${trimmed}.`;
  });

  // Convert LaTeX display & inline math into clean spoken English before stripping symbols
  s = s
    .replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
      const spoken = mathLatexToSpokenText(expr);
      return spoken ? `\n${spoken}.\n` : "";
    })
    .replace(/\\\[([\s\S]+?)\\\]/g, (_m, expr: string) => {
      const spoken = mathLatexToSpokenText(expr);
      return spoken ? `\n${spoken}.\n` : "";
    })
    .replace(/\\\((.+?)\\\)/g, (_m, expr: string) => {
      const spoken = mathLatexToSpokenText(expr);
      return spoken ? ` ${spoken} ` : "";
    })
    .replace(/(^|[^\\$])\$([^\n$]{1,180}?)\$(?!\$)/g, (full, lead: string, expr: string) => {
      // Skip currency-like tokens (e.g. "$50 ... $100")
      if (/^\d[\d,.]*\s/.test(expr)) return full;
      const spoken = mathLatexToSpokenText(expr);
      return spoken ? `${lead}${spoken}` : lead;
    })
    .replace(/\\\$/g, "$");

  // Markdown links -> spoken label, raw URLs removed
  s = s
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, "");

  // Strip inline citation markers ([EV-...], [S1], [1], [1, 2]) & format [Added Context]
  s = s
    .replace(/\[Added Context\]\s*:?/gi, "Added context: ")
    .replace(/\[EV-[A-Z0-9-]+\]/gi, "")
    .replace(/\[S\d+(?:\s*,\s*S?\d+)*\]/gi, "")
    .replace(/\[\d+(?:\s*,\s*\d+)*\]/g, "");

  // Markdown headings (both line-start and inline after title concatenation) -> sentence-ending punctuation
  s = s.replace(/(?:^|\n)\s*#{1,6}\s+(.+?)\s*(?=\n|$)/g, (_m, heading: string) => {
    const h = heading.trim();
    if (!h) return "\n";
    return /[.!?。！？:]$/.test(h) ? `\n${h} ` : `\n${h}. `;
  });
  s = s.replace(/(^|\s)#{1,6}\s+/g, "$1");

  // Remove Markdown table divider rows and turn pipes into commas
  s = s
    .replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, "")
    .replace(/\|/g, ", ");

  // Strip Markdown inline emphasis, blockquotes, and list bullet glyphs
  s = s
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|[.,!?;:]|$)/g, "$1$2")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*•▪►✓✔◦‣]\s+/gm, "")
    .replace(/^\s*\[[ xX]\]\s+/gm, "");

  // Fix broken PDF line-wrap hyphenations ("ques- tions" -> "questions", "CS0- 003" -> "CS0-003")
  s = s
    .replace(/([A-Z]{2,}\d*)-\s+(\d{2,})/g, "$1-$2")
    .replace(/([A-Za-z]{2,})-\s*\n\s*([a-z]{2,})/g, "$1$2")
    .replace(/([A-Za-z]{2,})-\s+([a-z]{2,})/g, "$1$2");

  // Collapse TOC dot-leaders (". . . . . 42" or "....... 42") and horizontal rules
  s = s
    .replace(/(?:\.\s*){3,}/g, ". ")
    .replace(/[·•…]{2,}/g, ". ")
    .replace(/[_=~-]{3,}/g, " ");

  // Convert multi-word ALL-CAPS headers ("PRAISE FOR PRACTICAL MALWARE ANALYSIS")
  // and standalone 4+ letter non-acronym ALL-CAPS words ("WARNING", "NOTE") into natural Title Case
  // so neural TTS never shouts or laughs, while keeping technical acronyms intact.
  s = s.replace(/\b[A-Z]{2,}(?:[ \t]+[A-Z]{2,})+\b/g, (phrase) => {
    const parts = phrase.split(/([ \t]+)/);
    let wordIdx = 0;
    return parts
      .map((part) => {
        if (!/^[A-Z]+$/.test(part)) return part;
        const formatted = formatCapsWord(part, wordIdx);
        wordIdx += 1;
        return formatted;
      })
      .join("");
  });
  s = s.replace(/\b([A-Z]{4,})\b/g, (word) => formatCapsWord(word, 0));

  // Clean up whitespace & stray duplicate punctuation
  s = s
    .replace(/[ \t]+/g, " ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/([.,!?;:])\1+/g, "$1")
    .replace(/,\s*\./g, ".")
    .replace(/\n{2,}/g, "\n")
    .trim();

  return s;
}

/**
 * Ensure a single phrase sent to Qwen3-TTS ends with clean terminal punctuation
 * so the 12Hz neural talker produces natural prosody and stops promptly at EOS.
 */
export function ensureTerminalPunctuation(phrase: string): string {
  const cleaned = cleanTextForTts(phrase).replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  if (/[.!?。！？]$/.test(cleaned)) return cleaned;
  if (/[,;:—–-]$/.test(cleaned)) {
    return `${cleaned.slice(0, -1).trimEnd()}.`;
  }
  return `${cleaned}.`;
}

/**
 * Convert technical study notation (certification names, exam codes, IPv4/CIDR,
 * abbreviations, math/CLI operators, and tricky acronyms) into clear spoken phrasing
 * specifically for Qwen3-TTS, while remaining strictly idempotent.
 */
export function prepareSpokenTextForNeuralTts(raw: string): string {
  let s = ensureTerminalPunctuation(raw);
  if (!s) return "";

  // 1. Common IT/cybersecurity names, OS names & spoken acronyms that neural TTS tends to slur or mis-spell
  s = s
    .replace(/\bATT&CK\b/gi, "Attack")
    .replace(/\bCompTIA\b/g, "Comp Tia")
    .replace(/\bmacOS\b/g, "Mac O S")
    .replace(/\biPadOS\b/g, "iPad O S")
    .replace(/\biOS\b/g, "I O S")
    .replace(/\bWIFI\b/g, "Wi-Fi")
    .replace(/\bx86_64\b/gi, "x86 64")
    .replace(/\bC\+\+(?=\s|[.,!?;:)\]]|$)/g, "C Plus Plus")
    .replace(/\bC#(?=\s|[.,!?;:)\]]|$)/g, "C Sharp")
    .replace(/\b([A-Za-z][A-Za-z0-9]*)\+(?=\s|[.,!?;:)\]]|$)/g, "$1 Plus")
    .replace(/\bSIEM\b/g, "seem")
    .replace(/\bSQLi\b/gi, "SQL injection")
    .replace(/\bDDoS\b/g, "D-Dos")
    .replace(/\bIPv([46])\b/gi, "IP version $1")
    .replace(/\bTCP\/IP\b/gi, "TCP IP")
    .replace(/\bI\/O\b/g, "I O")
    .replace(/\bR\/W\b/g, "read write")
    .replace(/\band\/or\b/gi, "and or");

  // 2. IPv4 addresses, CIDR notation, and host/IP port numbers
  s = s
    .replace(
      /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})\b/g,
      "$1 dot $2 dot $3 dot $4 slash $5"
    )
    .replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g, "$1 dot $2 dot $3 dot $4")
    .replace(/\b(localhost|\d{1,3}(?: dot \d{1,3}){3}):(\d{1,5})\b/gi, "$1 port $2")
    .replace(/(^|\s)\/(\d{1,2})(?=\s|[.,!?;:)\]]|$)/g, "$1slash $2");

  // 3. CVE IDs, crypto/encoding standards, exam codes, hex literals, Unix paths, and technical units
  s = s
    .replace(/\bCVE-(\d{4})-(\d{3,7})\b/gi, "CVE $1 $2")
    .replace(
      /\b(SHA|AES|RSA|UTF|TLS|WPA|PKCS|IEEE|ISO|NIST|RFC|CIS)-(\d+(?:\.\d+)?)\b/gi,
      (_m, std: string, ver: string) => `${std.toUpperCase()} ${ver}`
    )
    .replace(/\b([A-Z]{2,}\d+)-(\d{3,4})\b/g, "$1 dash $2")
    .replace(/\b0x([0-9A-Fa-f]{5,16})\b/g, (_m, hex: string) => `hex ${hex.toLowerCase()}`)
    .replace(
      /\b0x([0-9A-Fa-f]{1,4})\b/g,
      (_m, hex: string) => `hex ${hex.toUpperCase().split("").join(" ")}`
    )
    .replace(
      /(^|[\s([{"'])\/(etc|var|usr|bin|sbin|opt|tmp|dev|proc|sys|home|root|Users|Applications|Library)((?:\/[A-Za-z0-9._-]+)+)/g,
      (_m, lead: string, firstDir: string, rest: string) =>
        `${lead}slash ${firstDir}${rest.replace(/\//g, " slash ")}`
    )
    .replace(/\b(\d+(?:\.\d+)?)\s*Gbps\b/gi, "$1 gigabits per second")
    .replace(/\b(\d+(?:\.\d+)?)\s*Mbps\b/gi, "$1 megabits per second")
    .replace(/\b(\d+(?:\.\d+)?)\s*Kbps\b/gi, "$1 kilobits per second")
    .replace(/\b(\d+(?:\.\d+)?)\s*GHz\b/gi, "$1 gigahertz")
    .replace(/\b(\d+(?:\.\d+)?)\s*MHz\b/gi, "$1 megahertz")
    .replace(/\b(\d+(?:\.\d+)?)\s*kHz\b/gi, "$1 kilohertz")
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:TB|TiB)\b/g, "$1 terabytes")
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:GB|GiB)\b/g, "$1 gigabytes")
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:MB|MiB)\b/g, "$1 megabytes")
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:KB|KiB)\b/g, "$1 kilobytes")
    .replace(/\b(\d+(?:\.\d+)?)\s*ms\b/g, "$1 milliseconds");

  // 4. Abbreviations that cause awkward pauses or mispronunciations
  s = s
    .replace(/\be\.g\.(?!\w)/gi, "for example")
    .replace(/\bi\.e\.(?!\w)/gi, "that is")
    .replace(/\betc\.(?!\w)/gi, "et cetera")
    .replace(/\bvs\.(?!\w)/gi, "versus")
    .replace(/\bFigs\.\s*(?=\d)/gi, "Figures ")
    .replace(/\bFig\.\s*(?=\d)/gi, "Figure ")
    .replace(/\bCh(?:ap)?\.\s*(?=\d)/gi, "Chapter ")
    .replace(/\bSec\.\s*(?=\d)/gi, "Section ")
    .replace(/\bNo\.\s*(?=\d)/gi, "Number ");

  // 5. Inline arrows, comparisons, ampersands, and word/word slashes
  s = s
    .replace(/\s*(?:=>|⇒)\s*/g, " leads to ")
    .replace(/\s*(?:->|→)\s*/g, " to ")
    .replace(/\s*(?:>=|≥)\s*/g, " greater than or equal to ")
    .replace(/\s*(?:<=|≤)\s*/g, " less than or equal to ")
    .replace(/\s*(?:!=|≠)\s*/g, " not equal to ")
    .replace(/\s+&\s+/g, " and ")
    .replace(/(^|\s)~(?=\d)/g, "$1approximately ")
    .replace(/\b([A-Za-z0-9]{2,})\/([A-Za-z0-9]{2,})\b/g, "$1 slash $2");

  // 6. Strip stray code/bracket noise and re-normalize whitespace & terminal punctuation
  s = s
    .replace(/[{}\\^<>]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/([.,!?;:])\1+/g, "$1")
    .replace(/,\s*\./g, ".")
    .trim();

  if (!s) return "";
  if (/[.!?。！？]$/.test(s)) return s;
  if (/[,;:—–-]$/.test(s)) return `${s.slice(0, -1).trimEnd()}.`;
  return `${s}.`;
}

const NON_TERMINAL_SENTENCE_ABBREV_RE =
  /(?:^|[\s([{"'])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|fig|figs|ch|chap|sec|no|vol|pp|approx|est|dept|inc|ltd|co|corp|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|e\.g|i\.e|u\.s|u\.k|[a-z])\.$/i;

/**
 * Split cleaned text into natural sentences without fracturing abbreviations (e.g., Dr., No.),
 * decimals/versions (3.14, v2.1, 802.11), IPv4 addresses (192.168.1.1), or domain/file names.
 */
export function splitIntoSpeechSentences(cleaned: string): string[] {
  if (!cleaned) return [];
  const units: string[] = [];
  const lines = cleaned.split(/\n+/);

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) continue;

    let start = 0;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const isCjkEnd = ch === "。" || ch === "！" || ch === "？";
      const isAsciiEnd = ch === "." || ch === "!" || ch === "?";
      if (!isCjkEnd && !isAsciiEnd) continue;

      if (isAsciiEnd) {
        // Consume any trailing repeated punctuation (.!?) and closing quotes/brackets
        let end = i;
        while (end + 1 < line.length && /[.!?]/.test(line[end + 1])) end += 1;
        while (end + 1 < line.length && /["')\]”’]/.test(line[end + 1])) end += 1;

        const nextChar = end + 1 < line.length ? line[end + 1] : "";
        // Do NOT split if period is immediately followed by a non-space character (3.14, 192.168.1.1, e.g., example.com)
        if (ch === "." && nextChar && !/\s/.test(nextChar)) {
          i = end;
          continue;
        }
        // Do NOT split on known non-terminal abbreviations (Dr., No., Fig., e.g., i.e., vs.)
        if (ch === ".") {
          const uptoPeriod = line.slice(start, i + 1);
          if (NON_TERMINAL_SENTENCE_ABBREV_RE.test(uptoPeriod)) {
            i = end;
            continue;
          }
        }

        const seg = line.slice(start, end + 1).trim();
        if (seg) units.push(seg);
        start = end + 1;
        while (start < line.length && /\s/.test(line[start])) start += 1;
        i = start - 1;
      } else {
        const seg = line.slice(start, i + 1).trim();
        if (seg) units.push(seg);
        start = i + 1;
        while (start < line.length && /\s/.test(line[start])) start += 1;
        i = start - 1;
      }
    }

    if (start < line.length) {
      const tail = line.slice(start).trim();
      if (tail) units.push(tail);
    }
  }

  return units;
}

/**
 * Split cleaned Markdown/article text into responsive Qwen3-TTS chunks:
 * - Crisp first chunk (~135 chars) for fast time-to-first-audio without mid-sentence chopping
 * - Natural sentence-aligned follow-up chunks (~235 chars) for smooth background prefetching
 */
export function splitMarkdownForQwenSpeech(
  raw: string,
  firstMaxChars = 135,
  nextMaxChars = 235
): string[] {
  const cleaned = cleanTextForTts(raw);
  if (!cleaned) return [];

  // Split on real sentence boundaries and line breaks (safe for IPv4, decimals, and abbreviations)
  const rawUnits = splitIntoSpeechSentences(cleaned);
  const chunks: string[] = [];
  let current = "";

  const targetLimit = () => (chunks.length === 0 ? firstMaxChars : nextMaxChars);

  const flush = () => {
    const finalized = ensureTerminalPunctuation(current);
    if (finalized && /[\p{L}\p{N}]/u.test(finalized)) {
      chunks.push(finalized);
    }
    current = "";
  };

  for (const rawUnit of rawUnits) {
    const unit = rawUnit.replace(/\s+/g, " ").trim();
    if (!unit || !/[\p{L}\p{N}]/u.test(unit)) continue;

    // Never emit a tiny 1-2 word heading (< 30 chars, e.g. "Direct Answer." or "Untitled Note.")
    // on its own when another sentence follows — merge it into a full natural opening thought.
    const limit = current && current.length < 30 ? Math.max(targetLimit(), 145) : targetLimit();
    if (!current) {
      if (unit.length <= limit) {
        current = unit;
        continue;
      }
    } else if (`${current} ${unit}`.length <= limit) {
      current = `${current} ${unit}`;
      continue;
    } else if (current.length >= 30) {
      flush();
      if (unit.length <= targetLimit()) {
        current = unit;
        continue;
      }
    }

    // Break an extra-long sentence cleanly at clause punctuation (", ", "; ", ": ", " — ") first
    const clauses = unit.split(/(?<=[,;:])\s+|\s+[—–-]\s+/);
    for (const clause of clauses) {
      const part = clause.trim();
      if (!part) continue;
      const maxNow = current && current.length < 30 ? Math.max(targetLimit(), 145) : targetLimit();
      if (`${current} ${part}`.trim().length <= maxNow) {
        current = `${current} ${part}`.trim();
        continue;
      }
      if (current && current.length >= 30) flush();
      if (!current && part.length <= targetLimit()) {
        current = part;
        continue;
      }
      // Final word-level fallback for very long unpunctuated clauses
      const words = part.split(" ");
      for (const w of words) {
        const wMax = current && current.length < 30 ? Math.max(targetLimit(), 145) : targetLimit();
        if (current && current.length >= 30 && `${current} ${w}`.length > wMax) {
          flush();
        }
        current = current ? `${current} ${w}` : w;
      }
    }
  }

  if (current) flush();
  return chunks;
}
