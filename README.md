# Diploma Integrity & Authenticity on Blockchain

**Module:** Blockchain — GL5, INSAT (AY 2026–2027)
**Duration:** 4 weeks · **Team:** 2 students · **Language:** English · **Hosting:** GitHub (private)

This project studies the **feasibility** of verifying digital diplomas with a blockchain. Only the **SHA-256 hash** of each diploma PDF is published, either one by one or as the **Merkle root** of a whole class. A recruiter hashes the PDF they received and checks it against the registry, without an account, a transaction or gas.

We build and compare **two blockchain variants** and discuss a third, non-blockchain option in the report:

| | Variant | Status |
|---|---|---|
| **A** | **Private consortium blockchain**: 3 Geth nodes, PoW and PoA (Clique). This is the design required by the assignment, with our adjustments. | **Built** (graded core) |
| **B** | **Public network**: the same contract on a public Ethereum testnet, with issuers authorized by their keys | **Built** (extension) |
| **C** | **Traditional centralized system**: Ministry database + signed PDFs + transparency log | **Report only** |

> ⚠️ This README is both our **plan** and our **reproduction guide**. Commands marked *(planned)* are completed as the corresponding scripts are committed. Every deliverable must be reproducible from this file.

---

## Table of contents

1. [How it works](#1-how-it-works)
2. [Repository structure](#2-repository-structure)
3. [Prerequisites and versions](#3-prerequisites-and-versions)
4. [Variant A: private blockchain](#4-variant-a--private-blockchain)
5. [Smart contract: CertificateRegistry](#5-smart-contract--certificateregistry)
6. [Merkle tree convention](#6-merkle-tree-convention)
7. [Applications: issuance and verification](#7-applications--issuance-and-verification)
8. [Variant B: public network (Ethereum testnet)](#8-variant-b--public-network)
9. [Variant C: traditional system (report only)](#9-variant-c--traditional-system-report-only)
10. [Experiments](#10-experiments)
11. [Security analysis (STRIDE)](#11-security-analysis-stride)
12. [Validation scenarios](#12-validation-scenarios)
13. [Design decisions and rationale](#13-design-decisions-and-rationale)
14. [Known limits](#14-known-limits)
15. [Team and plan](#15-team-and-plan)
16. [Team decisions and points to mention to the TP supervisor](#16-team-decisions-and-points-to-mention-to-the-tp-supervisor)

---

## 1. How it works

```
ISSUANCE (University)                           VERIFICATION (Recruiter)
─────────────────────                           ────────────────────────
diploma.pdf ──SHA-256──► hash                   received.pdf ──SHA-256──► hash
                          │                                                 │
     single ──────────────┤                         (+ JSON proof if batch) │
     batch ──► Merkle tree ──► root                                         ▼
                          │                     rebuild root from hash + proof
                          ▼                                                 │
              CertificateRegistry (on-chain) ◄──── eth_call (read only) ────┘
                                                → VALID / REVOKED / UNKNOWN
```

- **PDFs never go on-chain.** No personal data (name, student ID…) is ever stored on-chain.
- **A modified PDF** has a different hash, so it is reported as *Unknown/invalid*.
- **A batch diploma** is verified by recomputing the Merkle root from its hash and its proof (about log₂(N) hashes), then comparing it with the root **read from the contract**.

---

## 2. Repository structure

```
.
├── README.md
├── network/
│   ├── pow/                    # Variant A – Proof of Work
│   │   ├── genesis.json
│   │   ├── docker-compose.yml
│   │   ├── static-nodes.json
│   │   └── scripts/            # init, start, stop, connect peers
│   ├── clique/                 # Variant A – Proof of Authority (Clique)
│   │   ├── genesis.json
│   │   ├── docker-compose.yml
│   │   ├── static-nodes.json
│   │   └── scripts/
│   └── rpc-filter/             # read-only RPC proxy in front of the Verifier node
│       ├── Dockerfile
│       └── filter.js
├── contracts/
│   └── CertificateRegistry.sol
├── test/                       # Hardhat tests (8 required cases + extras)
├── scripts/
│   ├── deploy.js               # deploys on pow / clique / testnet (Variant B)
│   ├── issue.js                # single issuance
│   ├── issue-batch.js          # Merkle root issuance
│   ├── revoke.js
│   └── grant-issuer.js         # Ministry (ADMIN) grants ISSUER_ROLE
├── merkle/
│   ├── build-tree.js           # builds the tree + one JSON proof per diploma
│   └── verify-proof.js
├── apps/
│   ├── issuer/                 # University app: pick PDFs, hash, issue, export proofs
│   └── verifier/               # Recruiter app: static HTML + ethers.js
├── samples/
│   ├── diplomas/               # fictitious diploma PDFs (≥ 10)
│   └── proofs/                 # generated JSON proofs
├── experiments/
│   ├── consensus/              # block time, confirmation delay, CPU (scripts + CSV)
│   ├── gas/                    # gasUsed: single vs. batch (scripts + CSV + chart)
│   └── resilience/             # protocols, commands, logs, screenshots
├── docs/
│   ├── bibliography.md         # Blockcerts, EBSI, ≥ 3 scientific references
│   ├── stride.md
│   └── screenshots/            # admin.peers, eth.blockNumber, hashes…
├── hardhat.config.js
├── package.json
└── .env.example                # RPC URLs, key file paths — NEVER commit .env
```

---

## 3. Prerequisites and versions

| Tool | Version | Notes |
|---|---|---|
| Docker + Docker Compose | recent (Docker Engine 24+ recommended) | One container per node; also used by `scripts/create-accounts.sh` |
| **Geth** | **1.11.6** (Docker image `ethereum/client-go:v1.11.6`) | PoW (Ethash) was removed in 1.12 and Clique in 1.14. 1.11 is the last version that supports both. |
| Node.js | 20 LTS or newer (developed on 24.11.1) | |
| npm | 10 or newer | |
| Hardhat | 2.x (`^2`, locked in `package-lock.json`) | With `@nomicfoundation/hardhat-toolbox` 5 |
| Solidity | 0.8.24 | OpenZeppelin 5 needs ^0.8.20 |
| OpenZeppelin Contracts | `^5` | `AccessControl`, `MerkleProof` |
| `@openzeppelin/merkle-tree` | `^1` | Off-chain tree **matching** the contract |
| ethers.js | `^6` | Scripts and verifier app |
| openssl | any | Random account passwords |

**Compiler constraint:** our PoW and Clique networks don't support `PUSH0` (Shanghai), so `hardhat.config.js` **must** set:

```js
solidity: {
  version: "0.8.24",
  settings: { evmVersion: "paris", optimizer: { enabled: true, runs: 200 } }
}
```

---

### Getting started

```bash
git clone <repo-url> && cd diploma-blockchain
npm install
npm run accounts:create     # needs Docker; creates keys/ (gitignored) and fills config/accounts.json
cp .env.example .env        # optional; only needed for the testnet
npm run compile
npm test
```

`scripts/create-accounts.sh` creates 5 accounts (`university-signer`, `ministry-signer`, `university-issuer`, `ministry-admin`, `outsider`) with the Geth 1.11.6 image. Each gets a random password in `keys/<name>/password.txt`. It refuses to overwrite existing accounts unless run with `--force`. **Never commit `keys/` or `.env`.** Compile, tests and the `hardhat`/`localhost` networks work without any keys.

**Sharing keys (one person creates, the other receives).** Only the machine that ran `accounts:create` has `keys/`. Send the folder to your teammate as an encrypted zip or through a password manager, **never through Git**. The teammate must **not** run the script (it would create different accounts that no longer match `config/accounts.json`). Scripts should pick accounts by name with `getWallet("ministry-admin", provider)` from `config/load-keys.js`, not by position. On `pow`/`clique`/`testnet`, `getSigners()` order is admin, issuer, outsider (admin, issuer on testnet); if any key is missing the list is empty. `--network testnet` stops with an error if `TESTNET_RPC_URL` is unset.

Shared interfaces fixed on Day 0: `contracts/ICertificateRegistry.sol`, `samples/proofs/example.json`, `deployments/example.json`, `config/networks.json`, `config/accounts.json`. `scripts/make-example-proof.js` regenerates the example proof.

---

## 4. Variant A: private blockchain

### 4.1 Node types and roles

Each node represents a different organization and has a different **type**. We separate three levels of roles:

| Level | 🎓 University | 🏛️ Ministry | 🔎 Verifier (public) |
|---|---|---|---|
| **Network: PoW** | Miner | Miner | **Non-mining node**: receives and checks every block |
| **Network: Clique** | **Signer** | **Signer** ("independent witness") | **Non-signer**: reads and checks every block |
| **Contract: issue / revoke** | `ISSUER_ROLE` | — | — |
| **Contract: governance** | — | `DEFAULT_ADMIN_ROLE` (**deployer**): grants/revokes `ISSUER_ROLE` | — |
| **Public access** | — | — | Read-only, through the **RPC filter** |

**Three separate keys per institution.** The signer key has to stay unlocked on the node, which is the most exposed place, so it must not hold any contract power.

| | Node key (`enode`, P2P only) | Signer key (blocks) | Account key (transactions) |
|---|---|---|---|
| University | ✅ | ✅ unlocked on node | ✅ `ISSUER`, used by scripts only |
| Ministry | ✅ | ✅ unlocked on node | ✅ `ADMIN`, kept offline / used rarely |
| Verifier | ✅ | ❌ | ❌ |

### 4.2 Network parameters

| Parameter | PoW | Clique |
|---|---|---|
| `networkid` / `chainId` | 42 | 43 *(different, so the two networks can never mix)* |
| Consensus parameters | `difficulty` (low, e.g. `0x20000`; recorded with every measurement) | `period: 5` s, `epoch: 30000` |
| Signers in `extradata` | — | University, Ministry |
| Discovery | `--nodiscover` + `static-nodes.json` / `admin.addPeer` | same |
| Docker network | static IPs (e.g. `172.25.0.11–13`) so `enode` URLs are stable | same |

Both networks can run side by side on one machine:

| Node | HTTP-RPC on host (PoW) | HTTP-RPC on host (Clique) | Exposure |
|---|---|---|---|
| University | `127.0.0.1:8042` | `127.0.0.1:9042` | Host scripts only |
| Ministry | `127.0.0.1:8043` | `127.0.0.1:9043` | Host scripts only |
| Verifier | not published | not published | Reached **only** through the RPC filter: **8080** (PoW), **9080** (Clique) |

P2P traffic stays inside each Docker network (static IPs), so no P2P port needs to be published.

**RPC namespaces:** `--http.api eth,net,web3` on every node. `admin`, `personal`, `miner` and `clique` are used **only** from the local console (`docker exec … geth attach`), never over HTTP.

### 4.3 Run it

```bash
# PoW (built)
cd network/pow
./scripts/init.sh            # geth init genesis.json for the 3 datadirs (--force wipes the chain)
./scripts/start.sh           # docker compose up -d; miner rewards go to the signer addresses
./scripts/connect-peers.sh   # writes static-nodes.json + config.toml, then admin.addPeer
./scripts/stop.sh            # stops the nodes, keeps the chain data
# Console on a node: docker exec pow-university geth attach /data/geth.ipc

# Clique (built)
cd network/clique
./scripts/init.sh            # geth init genesis.json for the 3 datadirs (--force wipes the chain)
./scripts/start.sh           # docker compose up -d; University and Ministry unlock their signer key
./scripts/connect-peers.sh   # admin.addPeer (optional: config.toml already reconnects the peers)
./scripts/snapshot.sh        # evidence: same block number and hash on the 3 nodes, signers
./scripts/stop.sh            # stops the nodes, keeps the chain data
# Console on a node: docker exec clique-university geth attach /data/geth.ipc
# Regenerate after a change in config/accounts.json: node scripts/make-genesis.js (then init.sh --force)
```

**PoW notes**
- The first start takes about 40 s: each miner builds its Ethash DAG before the first block.
- The Verifier node does **not** mine, in both networks: it only receives and checks blocks.
- PoW mining needs no key on the node, so the signer keys are **not** imported; the University and Ministry nodes only use the signer *addresses* as reward accounts.
- **Fixed node identities:** each node uses a committed key from `network/pow/nodekeys/` (`--nodekey`), so the `enode` URLs are the same on every machine. These keys only identify a node to its peers: they control no funded account and no role, so committing them is safe (never fund or grant a role to their addresses). A fresh clone connects with no extra step.
- Geth 1.11 ignores `static-nodes.json`; `config.toml` (`P2P.StaticNodes`) is what reconnects the peers after a restart. `static-nodes.json` is kept as a readable list. `connect-peers.sh` only calls `admin.addPeer` (useful right after the first start).
- `genesis.json`: chainId 42, difficulty `0x20000`, gas limit 30M, forks up to London (no Shanghai, so no `PUSH0`), 1000 ETH pre-funded to `ministry-admin`, `university-issuer` and `outsider` (the outsider needs gas to send test traffic and to show a rejected issuance).

**Clique notes**
- **2 signers only:** University and Ministry (`extraData` of block 0, generated by `scripts/make-genesis.js` from `config/accounts.json`). The Verifier is a read-only node: it never signs, has no key mounted, no unlocked account and no published port.
- Signer keys: `keys/<name>-signer` is mounted read-only at `/signer` on the two signer nodes and unlocked at start (`--unlock`, `--password`). `--allow-insecure-unlock` is required because Geth refuses to unlock an account while HTTP is enabled; the `eth` API can still use the unlocked key (`eth_sendTransaction`, `eth_sign`), so anything that reaches a signer's RPC can make the node sign. This is acceptable because the RPC is bound to `127.0.0.1`, the signer accounts start with no ETH and hold no role (they collect small transaction tips over time, so they can eventually pay gas, but a transaction sent from them has no special rights), `eth_sign` adds a fixed prefix so it cannot forge a block seal, and the RPC filter only ever points to the Verifier. The keys are never committed.
- **Clique signing rule:** a signer may sign at most 1 block out of every `floor(N/2)+1` consecutive blocks. With N = 2 signers the two must alternate, so if one stops, the other signs one more block and block production **halts** (the `Block sealing failed ... signed recently` warning). Reads keep working on every node. Production resumes when the other signer comes back. This is a liveness limit, not a safety one (see §10.3).
- Fixed node identities in `network/clique/nodekeys/` (new keys, not the PoW ones); `scripts/make-enodes.js` derives `static-nodes.json` and `config.toml` from them. Same rules as PoW: they control no funded account and no role.
- `genesis.json`: chainId 43, `period` 5, `epoch` 30000, difficulty `0x1`, gas limit 30M, forks up to London, 1000 ETH to `ministry-admin`, `university-issuer`, `outsider` (signers need no initial funds in Clique).

### 4.4 Check connectivity and sync (evidence)

`network/pow/scripts/snapshot.sh` and `network/clique/scripts/snapshot.sh` query the 3 nodes at the same instant and print peers, syncing (`currentBlock/highestBlock` while syncing), latest block number and hash. They retry until the three agree. The Clique one also prints `clique.getSigners()`.

Evidence: PoW `docs/screenshots/pow/sync-check.png`; Clique [`docs/screenshots/clique/sync-check.png`](docs/screenshots/clique/sync-check.png) (output of `snapshot.sh`: same block number and hash on the 3 nodes, 2 peers each, signers = University + Ministry).

On **each** node:

```js
admin.peers.length               // expected: 2
eth.blockNumber                  // same value on the 3 nodes
eth.getBlock(eth.blockNumber).hash   // same hash on the 3 nodes
eth.syncing                      // false once synchronized
clique.getSigners()              // Clique only: [University, Ministry]
```

Screenshots go in `docs/screenshots/{pow,clique}/`.

### 4.5 RPC filter (public read-only access)

Geth can only enable whole namespaces. `eth` contains both `eth_call` (safe) and `eth_sendTransaction` (dangerous), so a small Node.js proxy (`network/rpc-filter/filter.js`, Node 20, built-in modules only) sits in front of the **Verifier** node. Each network has its own filter container: `pow-rpc-filter` (`127.0.0.1:8080`, `172.25.0.20`) and `clique-rpc-filter` (`127.0.0.1:9080`, `172.26.0.20`). They start with the network (`start.sh`) and use `UPSTREAM_URL=http://verifier:8545`.

- **Allowlist:** `eth_call`, `eth_chainId`, `eth_blockNumber`, `net_version` (env `ALLOWED_METHODS`). Anything else gets JSON-RPC error `-32601` and is **never forwarded**.
- **Batches** (ethers v6 sends them): at most 20 items, each item counts towards the rate limit, and one forbidden method rejects the whole batch.
- **Requests are rebuilt, never forwarded as received:** each item is sent upstream with only `jsonrpc`, `id`, `method` and `params` (Geth's JSON decoder is case-insensitive, so an extra `Method` key could otherwise override the checked `method`). `params` must be an array (a missing one becomes `[]`), `id` must be a string, number or null (a missing `id` is rejected), both with `-32600`.
- **Limits:** only `POST` and `OPTIONS` (CORS preflight); body at most 64 KB (HTTP 413); invalid JSON gives `-32700`; **60 calls per minute per client IP** (`RATE_LIMIT_PER_MIN`, HTTP 429), kept in memory; upstream timeout 10 s with a generic error that does not reveal the upstream URL. CORS origin from `CORS_ORIGIN` (default `*`: the data is public and read-only).
- **Logs:** time, client IP, HTTP method, JSON-RPC method names and status; never the parameters. A rejected JSON-RPC call is still HTTP 200 (the refusal is in the JSON-RPC error), so check the error code, not only the status.
- The Verifier's Geth port is **not published**, and the filter must only ever point to the Verifier, never to a signer or miner node (a signer's `eth` API can still use its unlocked key, see Clique notes). Both Verifiers set `--rpc.gascap 25000000 --rpc.evmtimeout 5s` explicitly to bound `eth_call`.
- **Prototype limits:** the filter port is bound to `127.0.0.1`, not to the public internet. Through Docker Desktop all host clients appear to the filter with the same address (the Docker gateway, e.g. `172.25.0.1`), so the per-IP limit is effectively one shared limit there; behind a real reverse proxy the client address would need to come from that proxy. No TLS, no authentication, and the limit is lost when the filter restarts.

```bash
npm run test:filter                              # unit tests with a fake upstream (no Docker)
network/rpc-filter/check.sh <pow|clique>         # live check: allowed calls work, forbidden ones are rejected, ethers v6 reads
network/rpc-filter/check.sh clique --halt-test   # also stops clique-ministry: the chain halts, reads still work, then restart + snapshot.sh
```

Evidence (text outputs): `docs/screenshots/rpc-filter/` (`unit-tests.txt`, `pow-check.txt`, `clique-check.txt`, `pow-config.txt`). `eth_call` through the filter works; `eth_sendTransaction`, `eth_sign`, `admin_peers`, `personal_unlockAccount` and `miner_stop` are rejected.

---

## 5. Smart contract: CertificateRegistry

Solidity, OpenZeppelin `AccessControl` + `MerkleProof`. Deployed **from the Ministry's account**, which therefore receives `DEFAULT_ADMIN_ROLE`. The Ministry then grants `ISSUER_ROLE` to the University.

### 5.1 Interface (draft)

```solidity
enum Status { Unknown, Valid, Revoked }

bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");

// --- Issuance (ISSUER_ROLE) ---
function issue(bytes32 certHash) external;                        // reverts if already issued
function issueBatch(bytes32 merkleRoot, uint32 size)
    external returns (uint256 batchId);

// --- Revocation: only the ORIGINAL issuer ---
function revoke(bytes32 certHash, string calldata reason) external;
function revokeFromBatch(uint256 batchId, bytes32 certHash,
                         bytes32[] calldata proof, string calldata reason) external;

// --- Verification (view: no transaction, no gas) ---
function verify(bytes32 certHash) external view
    returns (Status status, address issuer, uint64 issuedAt, string memory reason);
function verifyBatch(uint256 batchId, bytes32 certHash, bytes32[] calldata proof)
    external view
    returns (Status status, address issuer, uint64 issuedAt, string memory reason);

// --- Events ---
event CertificateIssued(bytes32 indexed certHash, address indexed issuer);
event BatchIssued(uint256 indexed batchId, bytes32 merkleRoot, uint32 size, address indexed issuer);
event CertificateRevoked(bytes32 indexed certHash, address indexed revokedBy, string reason);
```

### 5.2 Rules

- **No double issuance:** a hash that's already issued individually cannot be issued again (custom error `AlreadyIssued`).
- **Batches are immutable:** a root is never replaced. Late graduates are issued **individually** or in a **new batch**.
- **Revocation targets one diploma**, never a whole batch. For a batch diploma, `revokeFromBatch` checks the Merkle proof and that `msg.sender` is the batch's issuer.
- **Only the original issuer can revoke.** Even a stolen ADMIN key cannot revoke another institution's diplomas.
- **The reason** is both emitted in the event (traceability) and stored, so the verifier can read it with a plain `eth_call`.
- **Corrections** = revoke the old hash (reason: "corrected") + issue the new PDF.
- `verify` / `verifyBatch` return `Revoked` whenever the hash is in the revocation list.

### 5.3 Tests (Hardhat network)

| # | Required case |
|---|---|
| 1 | Issuing a diploma |
| 2 | Double issuance is rejected |
| 3 | Issuance by an unauthorized account is rejected |
| 4 | Verifying a diploma |
| 5 | Revoking a diploma |
| 6 | Verifying a revoked diploma |
| 7 | Valid Merkle proof accepted |
| 8 | Incorrect Merkle proof rejected |

Extra cases: revocation by a non-original issuer rejected · `revokeFromBatch` with a wrong proof rejected · ADMIN grants/revokes `ISSUER_ROLE` · events emitted with the right arguments.

```bash
npx hardhat test                       # (planned)
REPORT_GAS=true npx hardhat test       # hardhat-gas-reporter
npx hardhat run scripts/deploy.js --network pow
npx hardhat run scripts/deploy.js --network clique
```

Deployed addresses are recorded in `deployments/{pow,clique}.json`.

---

## 6. Merkle tree convention

**The same convention must be used on both sides. Any mismatch makes every proof invalid.**

| Element | Convention |
|---|---|
| Diploma hash | `certHash = SHA-256(PDF bytes)` as `bytes32` |
| Leaf | `keccak256(bytes.concat(keccak256(abi.encode(certHash))))`, i.e. **double hashing** (OpenZeppelin `StandardMerkleTree` with type `["bytes32"]`) |
| Internal nodes | `keccak256` of the **sorted** pair (commutative hash, as in `MerkleProof`) |
| Off-chain library | `@openzeppelin/merkle-tree` |
| On-chain check | `MerkleProof.verify(proof, root, leaf)` |

**Why double hashing:** it prevents an internal node from being passed off as a leaf (second-preimage attack on Merkle trees).

The tree builder rejects **duplicate hashes** within a batch.

---

## 7. Applications: issuance and verification

**Stack:** JavaScript (Node.js + ethers.js v6), chosen for consistency with Hardhat, browser-native SHA-256 (WebCrypto) and a single language across the team.

### 7.1 Issuance app (University)

1. Select diploma PDFs → compute SHA-256.
2. **Single:** `issue(hash)`. **Batch:** build the tree → `issueBatch(root, size)`.
3. Generate **one JSON proof per diploma**:

```json
{
  "version": 1,
  "batchId": 3,
  "certHash": "0x2e95bf7f…",
  "proof": ["0x9d1915ee…", "0xfcf8a328…"],
  "merkleRoot": "0x7066650d…",
  "contractAddress": "0xAbC…",
  "chainId": 43,
  "issuer": "0xUniversity…"
}
```

### 7.2 Verification app (Recruiter)

Static HTML + ethers.js, talking **only** to the RPC filter of the Verifier node.

1. Select the PDF, hashed **in the browser** (the file is never uploaded).
2. Optionally load the JSON proof (batch diplomas).
3. Check that `chainId` and `contractAddress` in the JSON **match the app's own configuration**.
4. Call `verify` or `verifyBatch`. The **root is always read on-chain**, never taken from the JSON.
5. Show the result: ✅ **Valid** · ⚠️ **Revoked** (+ reason) · ❌ **Unknown / invalid**. Also show the **issuer address** and check it against the list of known issuers.

---

## 8. Variant B: public network

> Scope note: the assignment lists "deployment on Ethereum mainnet" and "public deployment" as **out of scope**. Variant B is therefore an **extension**, built on a **public testnet** (test ETH only, no real money) **after** the Variant A deliverables. See [§16](#16-team-decisions-and-points-to-mention-to-the-tp-supervisor).

### 8.1 Idea

- **Nobody runs the network:** it's maintained by the public Ethereum validator set (PoS).
- **Anyone can submit, but only known keys count:** diplomas are accepted only if they come from a key on the **trusted issuers list**.
- **Anyone can verify** from any public node.

### 8.2 Design

| Element | Choice |
|---|---|
| Network | Public Ethereum **testnet** (e.g. Sepolia; check that it is still the recommended application testnet) |
| Contract | Same `CertificateRegistry` (same tests, same Merkle convention) |
| Issuer authorization | `ISSUER_ROLE`, plus a published **trusted issuers list** (`issuers.json`: address → institution name) used by the verifier |
| Optional extension | **Signed issuance (EIP-712):** the university signs the hash off-chain, anyone relays it, and the contract checks the signature with `ECDSA.recover` |
| Confirmation | A diploma counts as issued only once its block is **finalized** (`provider.getBlock("finalized")`) |
| Batches | Strongly preferred, since every transaction costs fees |

### 8.3 Run it *(planned)*

```bash
cp .env.example .env     # RPC URL + key file paths (test keys only — never a mainnet key)
npx hardhat run scripts/deploy.js --network testnet
npx hardhat run scripts/issue-batch.js --network testnet
```

### 8.4 What we measure

gasUsed (same contract as A) · fee per diploma (single vs. batch) · time to **inclusion** and time to **finality** · comparison with Variant A.

---

## 9. Variant C: traditional system (report only)

A **Ministry-run central registry** + **digitally signed PDFs** (university signature) + an optional **transparency log** (append-only Merkle log whose root is published regularly outside the Ministry's control, as in Certificate Transparency).

Not implemented. It is the **baseline** in the report's comparison ([§14](#14-known-limits)).

---

## 10. Experiments

All measurements: **≥ 10 repetitions**, reported as **mean ± standard deviation**, with the conditions recorded (machine, Geth version, PoW difficulty, Clique period).

### 10.1 Consensus comparison (A: PoW vs. Clique)

| Metric | Method |
|---|---|
| Average block time | Timestamps of consecutive blocks |
| Confirmation delay | Time from sending a tx to its receipt (≥ 10 txs) |
| CPU per node | `docker stats` sampled during the runs |
| Network behavior | Observations (forks, uncles, empty blocks) |

### 10.2 Gas cost

| Case | Sizes |
|---|---|
| One diploma, single issuance | 1 |
| N diplomas issued one by one | 10, 50, 100 |
| N diplomas as one Merkle batch | 10, 50, 100 |

Source: `gasUsed` in the receipts. Output: table + chart (gas vs. number of diplomas). Variant B adds the fee per diploma and the time to finality.

### 10.3 Resilience (both PoW and Clique)

| Test | Commands (examples) | Observe |
|---|---|---|
| Stop + restart a node | `docker stop/start <node>` | Resync: `eth.syncing`, block number and hash on every node |
| Temporary disconnection | `admin.removePeer` / `docker network disconnect` | Pending txs, catch-up |
| Network partition | Disconnect {University} from {Ministry, Verifier} | Divergent heads per side |
| Reconnection | `admin.addPeer` / `docker network connect` | **Reorgs** (`Chain reorg detected` in logs) |
| Stop a Clique signer | `docker stop ministry` | With 2 signers, **block production halts**, but **reading/verification still works** |

For each test: protocol, commands, observations (block number and hash per node, pending txs) and interpretation.

---

## 11. Security analysis (STRIDE)

Full table in `docs/stride.md` (category · consequences · existing protections · improvements). Threats covered:

| Threat | Main STRIDE category | Our protections / proposals |
|---|---|---|
| Forged diploma | Spoofing | Hash not on-chain → invalid; only `ISSUER` can write |
| Modified PDF | Tampering | Different SHA-256 → invalid |
| Issuer private key theft | Spoofing / Elevation | Separate signer vs. ISSUER keys; ADMIN revokes the role; all fake issuances are visible on-chain |
| Fraudulent issuance | Elevation of privilege | AccessControl; verifier shows the issuer address; proposals: multisig, timelock |
| Unauthorized revocation | Tampering | Only the **original issuer** can revoke |
| Node unavailability | Denial of service | Each node has a full copy; reads keep working even if the chain halts |
| Synchronization problems | Tampering / DoS | Shared genesis, network ID, static peers; no finality in Clique → wait for confirmations |
| Unauthorized RPC access | Information disclosure / Elevation | RPC filter (allowlist, batch and body limits, per-IP rate limit, tested in `network/rpc-filter/`), no `admin/personal` over HTTP, no keys on the Verifier. **Bypass found and fixed:** `{"method":"eth_call","Method":"web3_clientVersion"}` passed the allowlist and was forwarded unchanged, and Geth (Go's JSON decoder matches keys case-insensitively) ran the blocked method (reproduced on the live network). The filter now rebuilds every item with only `jsonrpc`, `id`, `method` and `params` (and rejects `params` that is not an array or an `id` that is not a string, number or null), so extra keys never reach Geth; unit tests and `check.sh` cover it (`docs/screenshots/rpc-filter/bypass-before.txt`, `bypass-after.txt`). Real example: on a Clique signer the `eth` API can still use the unlocked key (`eth_sendTransaction`, `eth_sign`), so any process on the host (`127.0.0.1:9042/9043`) or on `clique-net` can make the node sign. Mitigations: RPC bound to `127.0.0.1`, signer accounts that start with no ETH, hold no role and have no special rights (tips accumulate slowly), and the filter must point **only** at the Verifier |
| Someone presents another person's genuine PDF | Spoofing | Out of the chain's reach → identity check by the recruiter |
| University + Ministry collusion | Tampering | Not prevented with 2 signers → more independent signers, public anchoring (Variant B) |

---

## 12. Validation scenarios

| # | Scenario | Variant | Shown in |
|---|---|---|---|
| 1 | Diploma issued by the University node is verified from the Verifier node | A (+B) | Session A-I2, video |
| 2 | Modified PDF is rejected | A (+B) | Session A-I2, video |
| 3 | Revoked diploma is identified as revoked | A (+B) | Session A-I2, video |
| 4 | Unauthorized account cannot issue | A (+B) | Session A-I2, video |
| 5 | Batch diploma verified with its Merkle proof | A (+B) | Session A-I2, video |
| 6 | Modified Merkle proof is rejected | A (+B) | Session A-I2, video |
| 7 | Stopped node resyncs after restart | A | Session A-I3, video |
| 8 | Network partition + reconnection, reorgs analyzed | A | Session A-I3, video |

Demo video: **≤ 5 minutes**, all 8 scenarios.

---

## 13. Design decisions and rationale

| # | Decision | Why |
|---|---|---|
| D1 | **Typed nodes** (University / Ministry / Verifier) with separate network, contract and access roles | Separation of powers |
| D2 | **Verifier = read-only public node.** Clique has 2 signers (University + Ministry). | The Verifier exists so that anyone can query and verify, so it holds no key and signs nothing. The Ministry is an independent witness, so a single institution cannot write the chain alone. Trade-off: stopping one signer halts block production, but reading keeps working. |
| D3 | **Ministry = ADMIN (deployer)**, University = ISSUER | Governance in the contract, because Clique cannot give a non-signer control over signers |
| D4 | **Separate keys:** node / signer / account | A leaked signer key cannot issue diplomas or change roles |
| D5 | **Only the original issuer revokes** | Limits the damage of a stolen ADMIN key |
| D6 | **Immutable batches**; latecomers issued individually or in a new batch | Existing proofs must stay valid |
| D7 | **OpenZeppelin Merkle convention** (double-hashed leaves, sorted pairs) | Contract and app match by construction; blocks second-preimage attacks |
| D8 | **Root always read on-chain**; JSON's `chainId`/address checked against the app config | Otherwise a forger could supply their own tree or contract |
| D9 | **Public read-only access via an RPC filter** | "Anyone can verify" without exposing write or admin methods |
| D10 | **Confirmation after several blocks** (A) / **after finality** (B) | Clique has no finality, so recent blocks can be reorganized |
| D11 | **JavaScript stack** | Same language as Hardhat; SHA-256 in the browser keeps PDFs private |

---

## 14. Known limits

Discussed in depth in the report:

- **Is a blockchain needed at all?** With one trusted authority, a centralized system (Variant C) gives comparable guarantees at lower cost. The blockchain's unique property is that **no single party controls the registry**, which only matters when no single party is trusted (multi-institution or cross-border, as with EBSI).
- **Two signers = weak protection:** it holds against **one** compromised party, not against **collusion** of both.
- **Prototype on a single host:** all signers run on one machine, so the "independent signers" assumption does not hold. In production, each signer would be run by a different institution on its own infrastructure.
- **No finality in Clique:** reorgs are possible, as the partition test shows.
- **Obsolete stack:** Geth 1.11 is required because newer versions removed PoW and Clique, so it receives no security updates.
- **The hash checks the file, not its content:** a re-saved or scanned genuine PDF fails verification.
- **A valid hash does not prove who is presenting it.**
- **Operational cost:** nodes, key management, new skills for every institution.

**Comparison of the three variants:**

| | A. Private blockchain | B. Public network | C. Traditional |
|---|---|---|---|
| Who controls the data | University + Ministry | Nobody | Ministry |
| Ministry alone can rewrite history | No | No | **Yes** |
| University + Ministry together can rewrite | **Yes** | No | **Yes** |
| Verification if the Ministry is offline | Works | Works | Stops |
| Cost / complexity | High | Medium (fees) | Low |
| Maintenance | Obsolete Geth | Maintained | Mature |
| Cross-border | If all join | Natural | Hard |
| Best when | Large consortium of independent institutions | No trusted authority / international | One trusted authority |

---

## 15. Team and plan

The team has **2 members** (the assignment is sized for 4). Work is split by **layer**, so each member owns a clear part of the Git history:

| Member | Role | Owns |
|---|---|---|
| **M1** — _Name_ | **Infrastructure & security** | Geth networks (PoW + Clique), Docker, peers and sync, RPC filter, consensus measurements, resilience tests, STRIDE |
| **M2** — _Name_ | **Contract & applications** | `CertificateRegistry`, Hardhat tests, deployment, Merkle tree, issuer and verifier apps, gas measurements, Variant B |
| **Both** | — | Bibliography, report, demo video, final review. Each tests the other's part. |

**Working rules**
- Each member works on **their own branches** and opens **pull requests**; the other reviews. The Git history then shows each person's contribution (used for individual grading).
- **Parts in sequence:** (1) Day 0 together, where every shared interface is fixed: contract interface (§5.1, committed as `contracts/ICertificateRegistry.sol`), JSON proof format (§7.1), `config/networks.json`, `deployments/<network>.json` format. (2) Two **independent tracks**: neither member waits for the other, and each uses only what is merged in `main`. (3) **Integration sessions**: A-I1 deploy, A-I2 demo rehearsal, A-I3 final run for Architecture A, and B3 for Architecture B (see the table below).
- M2 develops and tests on a **local Hardhat node**; M1 generates its own test traffic (`traffic.js`). Neither track needs the other's scripts.

Work is organized by **architecture**, each split into **infrastructure (M1)** and **smart contract & apps (M2)**. Each step ends with a pull request merged into `main`. Order: Day 0 → Architecture A → Architecture B (only after session A-I2).

| | Infrastructure (M1) | Smart contract & apps (M2) | Integration (together) |
|---|---|---|---|
| **Day 0** | Repo, tools, accounts, `config/networks.json` | Hardhat project, `ICertificateRegistry.sol`, example JSON proof, deployments format | — |
| **A · Private blockchain** | 1. PoW network · 2. Clique network · 3. First measurements · 4. RPC filter · 5. Measurement scripts + `traffic.js` · 6. Full consensus measurements · 7. Resilience tests | 1. Contract v1 · 2. Finish the contract · 3. Tests · 4. Deploy + CLI scripts · 5. Merkle tooling · 6. Issuer app · 7. Verifier app · 8. Demo data · 9. Gas measurements | A-I1 Deploy (after A1-4, A2-4) · A-I2 Demo rehearsal (after A1-5, A2-8) · A-I3 Final run (after A1-7, A2-9) |
| **B · Public blockchain** | 1. Testnet + RPC access · 2. Accounts + test ETH · 3. Trusted issuers list · 4. RPC filter in front of the provider · 5. Inclusion + finality measurements | 1. Testnet config · 2. Deploy + verify source · 3. Issue a class · 4. Apps on the testnet ("Pending finality") · 5. *Optional:* EIP-712 signed issuance · 6. Fee measurements | B3 (after B1-4, B2-4): scenarios 1–6 on the testnet, comparison with A |
| **Shared** | Bibliography (EBSI, Certificate Transparency, 2 papers) · STRIDE lead · report assembly · video 7–8 | Bibliography (Blockcerts, Wüst & Gervais) · STRIDE review · video 1–6 + editing | — |

The course still requires a **Git tag every week** (`semaine-1`, `semaine-2`, …, `final`) and a **10-minute progress update** in the TP session: each week, tag `main` with whatever is merged. A deliverable counts only if it is **in the repo and reproducible from this README**.

**Report sections by owner:** M1 writes network, consensus, experiments (consensus + resilience) and STRIDE. M2 writes contract design, Merkle, applications, gas and Variant B. Together: introduction, state of the art, comparison A / B / C, limits, conclusion.

**If time runs short, cut in this order:** (1) Variant B, (2) extra tests beyond the 8 required ones, (3) RPC filter rate limiting. Never cut the 8 validation scenarios or the measurements; they carry most of the grade.

**Grading weights:** smart contract & Merkle 25% · private PoW/PoA network 20% · experiments & resilience 20% · application & demo 15% · STRIDE 10% · report 10%.

---

## 16. Team decisions and points to mention to the TP supervisor

| # | Topic | Team decision | To mention at the `semaine-1` check-in |
|---|---|---|---|
| 1 | **Verifier node type** | **Read-only node**, open to the public for queries and verification. It holds no key and does not sign blocks. | The diagram labels it "lecture et minage". We explain our choice (D2): no key on the public node. |
| 2 | **Variant B** | Built on a **public Ethereum testnet** | Public deployment is listed as out of scope, so we present B as an **extension**, done after Variant A. |
| 3 | **Merkle convention** | **OpenZeppelin standard** (double-hashed leaves, sorted pairs, `@openzeppelin/merkle-tree`) | Ask whether a specific convention is expected. If not, we keep this one. |
| 4 | **Language** | **English**: README, code comments, report | — |
| 5 | **Repository** | **GitHub**, private, supervisor invited as a collaborator | Ask for the supervisor's GitHub username. |
| 6 | **Team size** | **2 members** instead of 4 | Ask whether the scope is reduced. Variant B is the first thing we drop if needed. |
