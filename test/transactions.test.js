import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import Big from "big.js";

import { process_tx } from "../transactions_program.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.join(__dirname, "fixtures");
const repoRoot = path.join(__dirname, "..");

function runCli(fixtureName) {
  const indexPath = path.join(repoRoot, "index.js");
  const fixturePath = fixtureName ? path.join(fixturesDir, fixtureName) : null;
  const args = fixturePath ? [indexPath, fixturePath] : [indexPath];

  return spawnSync(process.execPath, args, { encoding: "utf8" });
}

function emptyState() {
  return { accounts: new Map(), txns: new Map() };
}

test("process_tx: deposit creates an account and records the transaction", () => {
  const { accounts, txns } = emptyState();

  process_tx({
    accounts,
    txns,
    record: { type: "deposit", client: "1", tx: "1", amount: "1.0000" }
  });

  const account = accounts.get(1);
  assert.ok(account, "account should exist after a deposit");
  assert.equal(account.available.toFixed(4), "1.0000");
  assert.equal(account.held.toFixed(4), "0.0000");
  assert.equal(account.locked, false);

  const txn = txns.get(1);
  assert.ok(txn, "deposit should be stored for later disputes");
  assert.equal(txn.kind, "deposit");
  assert.equal(txn.client, 1);
  assert.equal(txn.amount.toFixed(4), "1.0000");
  assert.equal(txn.disputed, false);
});

test("process_tx: withdrawal is ignored when funds are insufficient", () => {
  const { accounts, txns } = emptyState();

  process_tx({
    accounts,
    txns,
    record: { type: "deposit", client: "1", tx: "1", amount: "1.0000" }
  });
  process_tx({
    accounts,
    txns,
    record: { type: "withdrawal", client: "1", tx: "2", amount: "2.0000" }
  });

  const account = accounts.get(1);
  assert.equal(account.available.toFixed(4), "1.0000");
  assert.equal(txns.has(2), false, "ignored withdrawals should not be recorded");
});

test("process_tx: duplicate tx ids are ignored", () => {
  const { accounts, txns } = emptyState();

  process_tx({
    accounts,
    txns,
    record: { type: "deposit", client: "1", tx: "1", amount: "1.0000" }
  });
  process_tx({
    accounts,
    txns,
    record: { type: "deposit", client: "1", tx: "1", amount: "5.0000" }
  });

  const account = accounts.get(1);
  assert.equal(account.available.toFixed(4), "1.0000");
  assert.equal(txns.get(1).amount.toFixed(4), "1.0000");
});

test("process_tx: dispute moves deposit from available to held", () => {
  const { accounts, txns } = emptyState();

  process_tx({
    accounts,
    txns,
    record: { type: "deposit", client: 1, tx: 1, amount: "5.0000" }
  });
  process_tx({
    accounts,
    txns,
    record: { type: "withdrawal", client: 1, tx: 2, amount: "4.0000" }
  });
  process_tx({ accounts, txns, record: { type: "dispute", client: 1, tx: 1 } });

  const account = accounts.get(1);
  assert.equal(account.available.toFixed(4), "-4.0000");
  assert.equal(account.held.toFixed(4), "5.0000");
  assert.equal(txns.get(1).disputed, true);
});

test("process_tx: resolve returns funds to available", () => {
  const { accounts, txns } = emptyState();

  process_tx({
    accounts,
    txns,
    record: { type: "deposit", client: 1, tx: 1, amount: "5.0000" }
  });
  process_tx({ accounts, txns, record: { type: "dispute", client: 1, tx: 1 } });
  process_tx({ accounts, txns, record: { type: "resolve", client: 1, tx: 1 } });

  const account = accounts.get(1);
  assert.equal(account.available.toFixed(4), "5.0000");
  assert.equal(account.held.toFixed(4), "0.0000");
  assert.equal(txns.get(1).disputed, false);
});

test("process_tx: chargeback locks the account and blocks later transactions", () => {
  const { accounts, txns } = emptyState();

  process_tx({
    accounts,
    txns,
    record: { type: "deposit", client: 1, tx: 1, amount: "5.0000" }
  });
  process_tx({ accounts, txns, record: { type: "dispute", client: 1, tx: 1 } });
  process_tx({ accounts, txns, record: { type: "chargeback", client: 1, tx: 1 } });
  process_tx({
    accounts,
    txns,
    record: { type: "deposit", client: 1, tx: 2, amount: "1.0000" }
  });

  const account = accounts.get(1);
  assert.equal(account.available.toFixed(4), "0.0000");
  assert.equal(account.held.toFixed(4), "0.0000");
  assert.equal(account.locked, true);
  assert.equal(txns.has(2), false, "transactions for locked accounts should be ignored");
});

test("process_tx: dispute/resolve/chargeback only apply to deposits", () => {
  const { accounts, txns } = emptyState();

  process_tx({
    accounts,
    txns,
    record: { type: "deposit", client: 1, tx: 1, amount: "5.0000" }
  });
  process_tx({
    accounts,
    txns,
    record: { type: "withdrawal", client: 1, tx: 2, amount: "1.0000" }
  });

  process_tx({ accounts, txns, record: { type: "dispute", client: 1, tx: 2 } });
  process_tx({ accounts, txns, record: { type: "resolve", client: 1, tx: 2 } });
  process_tx({ accounts, txns, record: { type: "chargeback", client: 1, tx: 2 } });

  const account = accounts.get(1);
  assert.equal(account.available.toFixed(4), "4.0000");
  assert.equal(account.held.toFixed(4), "0.0000");
  assert.equal(account.locked, false);
});

test("process_tx: bad records are ignored instead of throwing", () => {
  const { accounts, txns } = emptyState();

  process_tx({ accounts, txns, record: {} });
  process_tx({ accounts, txns, record: { type: "deposit", client: "x", tx: "1", amount: "1.0" } });
  process_tx({ accounts, txns, record: { type: "deposit", client: "1", tx: "x", amount: "1.0" } });
  process_tx({ accounts, txns, record: { type: "deposit", client: "1", tx: "1", amount: "" } });
  process_tx({ accounts, txns, record: { type: "deposit", client: "1", tx: "1", amount: "0" } });
  process_tx({ accounts, txns, record: { type: "deposit", client: "1", tx: "1", amount: "-1" } });
  process_tx({ accounts, txns, record: { type: "deposit", client: "1", tx: "1", amount: "not-a-number" } });

  assert.equal(accounts.size, 1, "an account may be created even if the transaction is ignored");
  const account = accounts.get(1);
  assert.equal(account.available.toFixed(4), "0.0000");
  assert.equal(account.held.toFixed(4), "0.0000");
  assert.equal(account.locked, false);
  assert.equal(txns.size, 0);
});

test("CLI: prints expected balances for a basic input file", () => {
  const result = runCli("basic_success.csv");
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");

  const expected = [
    "client,available,held,total,locked",
    "1,0.5000,0.0000,0.5000,false",
    "2,1.5000,0.0000,1.5000,false",
    ""
  ].join("\n");

  assert.equal(result.stdout, expected);
});

test("CLI: skips invalid rows but still produces output", () => {
  const result = runCli("ignore_invalid_rows.csv");
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");

  const expected = [
    "client,available,held,total,locked",
    "1,1.2345,0.0000,1.2345,false",
    ""
  ].join("\n");

  assert.equal(result.stdout, expected);
});

test("CLI: chargeback locks the account and removes the held amount", () => {
  const result = runCli("chargeback_two_accounts.csv");
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");

  const expected = [
    "client,available,held,total,locked",
    "1,0.0000,0.0000,0.0000,true",
    "2,5.0000,0.0000,5.0000,false",
    ""
  ].join("\n");

  assert.equal(result.stdout, expected);
});

test("CLI: missing input path exits with code 1 and prints help", () => {
  const result = runCli(null);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /How to invoke: node index\.js transactions\.csv/);
});

test("CLI: missing file exits with code 1 and prints a readable error", () => {
  const missing = path.join(fixturesDir, "does_not_exist.csv");
  const indexPath = path.join(repoRoot, "index.js");
  const result = spawnSync(process.execPath, [indexPath, missing], { encoding: "utf8" });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Failed reading!:/);
});

test("CLI: parse errors exit with code 1", () => {
  const result = runCli("bad_csv_parse_error.csv");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Failed parsing!:/);
});

test("CLI: handles extra whitespace in amounts", () => {
  const { accounts, txns } = emptyState();
  process_tx({
    accounts,
    txns,
    record: { type: "deposit", client: "1", tx: "1", amount: "  1.5000 " }
  });

  const account = accounts.get(1);
  assert.equal(account.available.eq(new Big("1.5000")), true);
});
