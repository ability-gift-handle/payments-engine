import fs from "node:fs";
import process from "node:process";
import { parse } from "csv-parse";
import Big from "big.js";

function fetch_account(accounts, clientId) {
  let account = accounts.get(clientId);
  if (!account) {
    account = { available: new Big(0), held: new Big(0), locked: false };
    accounts.set(clientId, account);
  }
  return account;
}

function convert_id(value) {
  const n = Number.parseInt(String(value), 10);
  if (!Number.isSafeInteger(n) || n < 0) {
    return null;
  }
  return n;
}

function amount_to_bignum(value) {
  if (value === undefined || value === null) {
    return null;
  }
  const s = String(value).trim();
  if (s.length === 0) {
    return null;
  }
  try {
    return new Big(s);
  } catch {
    return null;
  }
}

function format_out(amount) {
  return amount.toFixed(4);
}

function process_tx({ accounts, txns, record }) {
  const type = String(record.type ?? "").trim().toLowerCase();
  const clientId = convert_id(record.client);
  const txId = convert_id(record.tx);
  if (!type || clientId === null || txId === null) {
    return;
  }

  const account = fetch_account(accounts, clientId);
  if (account.locked) {
    return;
  }

  if (type === "deposit" || type === "withdrawal") {
    const amount = amount_to_bignum(record.amount);
    if (!amount || amount.lte(0)) {
      return;
    }
    if (txns.has(txId)) {
      return;
    }

    if (type === "deposit") {
      account.available = account.available.plus(amount);
      txns.set(txId, { client: clientId, kind: "deposit", amount, disputed: false });
      return;
    }

    if (account.available.gte(amount)) {
      account.available = account.available.minus(amount);
      txns.set(txId, { client: clientId, kind: "withdrawal", amount, disputed: false });
    }
    return;
  }

  if (type === "dispute" || type === "resolve" || type === "chargeback") {
    const txn = txns.get(txId);
    if (!txn) {
      return;
    }
    if (txn.client !== clientId) {
      return;
    }
    if (txn.kind !== "deposit") {
      return;
    }

    if (type === "dispute") {
      if (txn.disputed) {
        return;
      }
      account.available = account.available.minus(txn.amount);
      account.held = account.held.plus(txn.amount);
      txn.disputed = true;
      return;
    }

    if (type === "resolve") {
      if (!txn.disputed) {
        return;
      }
      account.held = account.held.minus(txn.amount);
      account.available = account.available.plus(txn.amount);
      txn.disputed = false;
      return;
    }

    if (type === "chargeback") {
      if (!txn.disputed) {
        return;
      }
      account.held = account.held.minus(txn.amount);
      txn.disputed = false;
      account.locked = true;
    }
  }
}

async function main() {
  const inputPath = process.argv[2];
  if (!inputPath) {
    process.stderr.write(`How to invoke: node index.js transactions.csv\n`);
    process.exitCode = 1;
    return;
  }

  const accounts = new Map();
  const txns = new Map();

  const parser = parse({
    columns: (header) => header.map((h) => String(h).trim()),
    trim: true,
    skip_empty_lines: true,
    relax_column_count: true
  });

  const input = fs.createReadStream(inputPath);

  parser.on("readable", () => {
    // the parser is responsible for converting streamed input of variable size to rows that can
    // be iterated over
    let record;
    while ((record = parser.read()) !== null) {
      try {
        process_tx({ accounts, txns, record });
      } catch {
        // Skip broken formatting and keep going.
      }
    }
  });

  await new Promise((resolve) => {
    parser.on("end", resolve);
    parser.on("error", (err) => {
      process.stderr.write(`Failed parsing!: ${err.message}\n`);
      process.exitCode = 1;
      resolve();
    });
    input.on("error", (err) => {
      process.stderr.write(`Failed reading!: ${err.message}\n`);
      process.exitCode = 1;
      parser.destroy(err);
      resolve();
    });
    input.pipe(parser);
  });

  process.stdout.write("client,available,held,total,locked\n");
  const clients = Array.from(accounts.keys()).sort((a, b) => a - b);
  for (const client of clients) {
    const account = accounts.get(client);
    const total = account.available.plus(account.held);
    process.stdout.write(
      `${client},${format_out(account.available)},${format_out(account.held)},${format_out(total)},${account.locked}\n`
    );
  }
}

export { process_tx, main };
