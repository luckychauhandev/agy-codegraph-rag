import fs from 'node:fs';

const DESTRUCTIVE_PATTERNS = [
  { re: /\bDROP\s+(?:DATABASE|SCHEMA|TABLE)\b/i, label: 'DROP DATABASE/SCHEMA/TABLE' },
  { re: /\bTRUNCATE\s+(?:TABLE\s+)?[A-Za-z0-9_`"]+/i, label: 'TRUNCATE TABLE' },
  { re: /\bphp\s+artisan\s+(?:migrate:fresh|migrate:reset|db:wipe)\b/i, label: 'Laravel destructive DB command' },
  { re: /\bprisma\s+migrate\s+reset\b/i, label: 'Prisma migrate reset' },
  { re: /\bgit\s+reset\s+--hard\b/i, label: 'git reset --hard' },
  { re: /\bgit\s+push\b[^\n]*(?:--force|-f)\b/i, label: 'git push --force' },
  { re: /\bgit\s+clean\b[^\n]*-[^\s]*f/i, label: 'git clean -f' },
  { re: /\brm\s+-[^\s]*r[^\s]*f\b/i, label: 'rm -rf' },
];

let raw = '';
try {
  raw = fs.readFileSync(0, 'utf8');
} catch {
  process.stdout.write(JSON.stringify({ decision: 'allow' }));
  process.exit(0);
}

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  process.stdout.write(JSON.stringify({ decision: 'allow' }));
  process.exit(0);
}

const cmd = String(payload?.toolCall?.args?.CommandLine || '');
for (const { re, label } of DESTRUCTIVE_PATTERNS) {
  if (re.test(cmd)) {
    process.stdout.write(
      JSON.stringify({
        decision: 'force_ask',
        reason: `Safety guard triggered (${label}): confirm before running destructive command.`,
      }),
    );
    process.exit(0);
  }
}

process.stdout.write(JSON.stringify({ decision: 'allow' }));
