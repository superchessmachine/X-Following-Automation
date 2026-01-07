#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const options = {
  csv: null,
  mode: 'drop',
  out: null,
};

const usage = () => {
  console.log(`Usage: node scripts/generate_unfollow_snippet.js --csv <path> [--mode drop|keep] [--out snippet.js]

Options:
  --csv, -c   Path to the CSV that contains a "username" column (required)
  --mode, -m  "drop" (unfollow listed handles) or "keep" (keep listed handles, unfollow others). Default: drop
  --out, -o   Optional file path to write the generated snippet. When omitted, the snippet is written to stdout.
`);
};

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--csv' || arg === '-c') {
    options.csv = args[i + 1];
    i += 1;
  } else if (arg === '--mode' || arg === '-m') {
    options.mode = args[i + 1] || options.mode;
    i += 1;
  } else if (arg === '--out' || arg === '-o') {
    options.out = args[i + 1];
    i += 1;
  } else if (arg === '--help' || arg === '-h') {
    usage();
    process.exit(0);
  } else {
    console.error(`Unknown argument: ${arg}`);
    usage();
    process.exit(1);
  }
}

if (!options.csv) {
  console.error('Missing required --csv argument.');
  usage();
  process.exit(1);
}

const resolvePath = (input) => path.resolve(process.cwd(), input);

const csvPath = resolvePath(options.csv);
if (!fs.existsSync(csvPath)) {
  console.error(`CSV file not found: ${csvPath}`);
  process.exit(1);
}

const csvContent = fs.readFileSync(csvPath, 'utf8');

const parseCsvHandles = (content) => {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    return [];
  }
  const rows = lines.slice(1);
  const handles = [];
  for (const row of rows) {
    let cell = row;
    if (cell.startsWith('"') && cell.endsWith('"')) {
      cell = cell.slice(1, -1);
    }
    cell = cell.replace(/""/g, '"');
    const normalized = cell.replace(/^@+/, '').trim().toLowerCase();
    if (normalized) {
      handles.push(normalized);
    }
  }
  return handles;
};

const handles = parseCsvHandles(csvContent);
if (handles.length === 0) {
  console.error('No usernames were found in the CSV file.');
  process.exit(1);
}

const normalizedMode = (options.mode || '').toLowerCase();
let strategy = 'unfollow-targets';
if (normalizedMode === 'keep' || normalizedMode === 'keep-targets') {
  strategy = 'keep-targets';
} else if (
  normalizedMode === 'drop' ||
  normalizedMode === 'remove' ||
  normalizedMode === 'unfollow' ||
  normalizedMode === ''
) {
  strategy = 'unfollow-targets';
} else {
  console.error(
    `Invalid --mode value "${options.mode}". Use "drop" to unfollow listed handles or "keep" to keep listed handles.`
  );
  process.exit(1);
}

const config = {
  strategy,
  targets: handles,
};

const templatePath = path.join(__dirname, 'templates', 'unfollow_runner_template.js');
const template = fs.readFileSync(templatePath, 'utf8');
const snippet = template.replace('/*__CONFIG__*/', JSON.stringify(config, null, 2));

if (options.out) {
  const outputPath = resolvePath(options.out);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, snippet);
  console.log(`Wrote unfollow snippet to ${outputPath}`);
} else {
  process.stdout.write(snippet);
}

