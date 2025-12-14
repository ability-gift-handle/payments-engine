# Payments Engine

## environment assumptions

- Node.js 20 or newer

## pull down

```bash
git clone <repo-url>
cd payments-engine
```

## install

```bash
npm install
```

## run

```bash
node index.js transactions.csv > accounts.csv
```

## run tests

```bash
npm test
```

## assumptions
- if an account is frozen, even deposits will not be allowed
- all decimal rounding is done at the point of final output. rounding decimals incrementally during processing can have different outcomes. if this assumption is not matched by the caller, that can result in unexpected outputs.
- errors with input files will sometimes be swallowed. based on the prefereces of the caller, this may or may not be the ideal design.
- we are storing de-duplicated transactions in memory. this may be somewhat better than loading a csv file into memory. if we need even better performance, we should store transactions on disk.