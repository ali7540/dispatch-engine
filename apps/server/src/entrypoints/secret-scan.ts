// Secret scan over the full git history plus the working tree (T36 AC3; security.md "no secrets in git").
// Equivalent of `gitleaks detect` without a new binary: well-known key formats + high-entropy values assigned to
// secret-looking names. Every added line of every commit on every ref is scanned, so a secret that was committed
// and later deleted is still found. Values are masked in the output. Exit code 1 if anything is found.
//   make secret-scan
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

interface Rule {
  id: string;
  re: RegExp;
  /** Capture group holding the secret (0 = whole match). */
  group?: number;
}

const RULES: Rule[] = [
  { id: 'private-key', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY( BLOCK)?-----/ },
  { id: 'aws-access-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'openai-key', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/ },
  { id: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { id: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { id: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: 'stripe-live-key', re: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/ },
  { id: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  // A URL with a password for a host that is not local (local dev/test containers use fixed dev passwords).
  {
    id: 'url-credentials',
    re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]+:([^\s@'"]{6,})@(?!localhost|127\.0\.0\.1|postgres(?:-test)?\b|redis(?:-test)?\b|host\.docker\.internal)/,
    group: 1,
  },
  // NAME=value / name: "value" where the name looks secret and the value looks random.
  {
    id: 'generic-secret',
    re: /\b[A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CLIENT_?SECRET)[A-Za-z0-9_]*\s*[:=]\s*['"]?([A-Za-z0-9+/_=.-]{20,})['"]?/i,
    group: 1,
  },
];

/** Obvious placeholders and test values: the generic rule ignores these. */
const PLACEHOLDER =
  /replace|change[-_]?me|example|placeholder|dummy|fake|sample|your[-_]|xxxx|test|dev[-_]|local|secret[-_]?here|not[-_]a[-_]secret|redacted|process\.env|settings\.|deps\.|\$\{|<[^>]*>/i;

/** A property path such as `e.LLM_DAILY_TOKEN_BUDGET` or `res.usage.inputTokens` is code, not a value. */
const CODE_REF = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+$/;

/** Shannon entropy in bits per character. Random 20+ char tokens are > 3.5; words and paths are lower. */
function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) h -= (n / s.length) * Math.log2(n / s.length);
  return h;
}

export interface Finding {
  rule: string;
  where: string;
  masked: string;
}

const mask = (v: string) => (v.length <= 8 ? '****' : `${v.slice(0, 4)}…${v.slice(-2)} (${v.length} chars)`);

/** Lock files and binary-ish assets: integrity hashes look random but are not secrets. */
const SKIP_FILE =
  /(^|\/)(package-lock\.json|.*\.lock|.*\.(png|jpg|jpeg|gif|webp|ico|pdf|woff2?|ttf|parquet|joblib|pkl))$/;

export function scanLine(line: string, where: string): Finding[] {
  const out: Finding[] = [];
  for (const rule of RULES) {
    const m = line.match(rule.re);
    if (!m) continue;
    const value = m[rule.group ?? 0] ?? m[0];
    if (rule.id === 'generic-secret' && (PLACEHOLDER.test(line) || CODE_REF.test(value) || entropy(value) < 3.5))
      continue;
    if (rule.id === 'url-credentials' && PLACEHOLDER.test(value)) continue;
    out.push({ rule: rule.id, where, masked: mask(value) });
  }
  return out;
}

function git(args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
}

/** Every added line in every commit reachable from any ref. */
export function scanHistory(): { commits: number; lines: number; findings: Finding[] } {
  const log = git(['log', '--all', '-p', '--no-color', '--unified=0', '--format=__COMMIT__ %H']);
  const findings: Finding[] = [];
  let commit = '';
  let file = '';
  let commits = 0;
  let lines = 0;
  for (const line of log.split('\n')) {
    if (line.startsWith('__COMMIT__ ')) {
      commit = line.slice(11, 19);
      commits++;
    } else if (line.startsWith('+++ ')) {
      file = line.slice(6);
    } else if (line.startsWith('+') && !SKIP_FILE.test(file)) {
      lines++;
      findings.push(...scanLine(line.slice(1), `${commit}:${file}`));
    }
  }
  return { commits, lines, findings };
}

/** Tracked and untracked-but-not-ignored files (what the next commit could contain). */
export function scanWorkingTree(): { files: number; findings: Finding[] } {
  const files = git(['ls-files', '-co', '--exclude-standard'])
    .split('\n')
    .filter((f) => f && !SKIP_FILE.test(f));
  const findings: Finding[] = [];
  let scanned = 0;
  for (const f of files) {
    let text: string;
    try {
      if (statSync(f).size > 2_000_000) continue;
      text = readFileSync(f, 'utf8');
    } catch {
      continue; // deleted in the working tree
    }
    scanned++;
    text.split('\n').forEach((line, i) => findings.push(...scanLine(line, `${f}:${i + 1}`)));
  }
  return { files: scanned, findings };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const h = scanHistory();
  const w = scanWorkingTree();
  console.log(`history: ${h.commits} commits, ${h.lines} added lines scanned → ${h.findings.length} findings`);
  console.log(`working tree: ${w.files} files scanned → ${w.findings.length} findings`);
  for (const f of [...h.findings, ...w.findings]) console.log(`  ${f.rule}  ${f.where}  ${f.masked}`);
  process.exitCode = h.findings.length + w.findings.length ? 1 : 0;
}
