> **About this file.** This is the full technical guide of the project (it was the README). The section numbers (§1 to §15) are kept on purpose: comments in the code and the report say "README section N", and they mean the section N of this file. The short overview is in the [README](../README.md).

The report is [report.pdf](report.pdf), built from [`report/`](../report/): rebuild `docs/report.pdf` each time the report changes (`cd report && latexmk -pdf main.tex && cp main.pdf ../docs/report.pdf`).

# Diploma Integrity and Authenticity without a Single Point of Trust: A Private Blockchain Approach

**Module:** Blockchain — GL5, INSAT (AY 2026–2027)

This project studies the **feasibility** of verifying digital diplomas with a blockchain. Only the **SHA-256 hash** of each diploma PDF is published, either one by one or as the **Merkle root** of a whole class. A recruiter hashes the PDF they received and checks it against the registry, without an account, a transaction or gas.

We build **one variant**, a private blockchain, with two consensus protocols (PoW and Clique). Two other options, a public network and a non-blockchain system, are discussed in the report:

| | Variant | Status |
|---|---|---|
| **A** | **Private consortium blockchain**: 3 Geth nodes, PoW and PoA (Clique). Main design of the project: typed nodes, consensus comparison, RPC filter. | **Networks, contract, Merkle tooling, scripts and the two applications built** |
| **B** | **Public network**: the same contract on a public Ethereum network, with issuers authorized by their keys | **Discussed in the report only** |
| **C** | **Traditional centralized system**: Ministry database + signed PDFs + transparency log | **Discussed in the report only** |

> ⚠️ This guide is both our **plan** and our **reproduction guide**. Commands marked *(planned)* are completed as the corresponding scripts are committed. Every deliverable must be reproducible from this file.

---

## Table of contents

1. [How it works](#1-how-it-works)
2. [Repository structure](#2-repository-structure)
3. [Prerequisites and versions](#3-prerequisites-and-versions)
4. [Variant A: private blockchain](#4-variant-a-private-blockchain)
5. [Smart contract: CertificateRegistry](#5-smart-contract-certificateregistry)
6. [Merkle tree convention](#6-merkle-tree-convention)
7. [Applications: issuance and verification](#7-applications-issuance-and-verification)
8. [Variant B: public network (report only)](#8-variant-b-public-network-report-only)
9. [Variant C: traditional system (report only)](#9-variant-c-traditional-system-report-only)
10. [Experiments](#10-experiments)
11. [Security analysis (STRIDE)](#11-security-analysis-stride)
12. [Validation scenarios](#12-validation-scenarios)
13. [Design decisions and rationale](#13-design-decisions-and-rationale)
14. [Known limits](#14-known-limits)
15. [Project organization](#15-project-organization)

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
├── README.md               # short overview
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
│   ├── ICertificateRegistry.sol
│   ├── CertificateRegistry.sol # version 3
│   └── MultiSig.sol            # 2-of-3 wallet (Ministry and University)
├── test/                       # Hardhat tests (8 required cases + extras)
├── scripts/
│   ├── deploy.js               # two multisigs + registry, on pow / clique (and localhost)
│   ├── check-deployment.js     # read-only check of a deployment
│   ├── check-unauthorized.js   # scenario 4: simulates issue() as several accounts (read only)
│   ├── issue.js                # propose one diploma to the University multisig
│   ├── issue-batch.js          # propose a class as one Merkle root, then write the proofs
│   ├── revoke.js               # propose a revocation (single or batch diploma)
│   ├── approve.js              # second owner: show, check, approve, run
│   ├── make-diplomas.js        # generates the 12 fictitious PDFs of samples/diplomas/
│   ├── build-apps.js           # builds the verifier page (esbuild) and its config
│   └── lib/                    # multisig.js (propose, approve), issuance.js, cli.js
├── merkle/
│   ├── lib.js                  # hashes, tree, proofs, checks, verification (shared with the apps)
│   ├── abi.js                  # the parts of the ABIs the scripts and the apps use
│   ├── build-tree.js           # offline: each file, its hash, the root
│   └── verify-proof.js         # recruiter check, read only through the RPC filter
├── apps/
│   ├── issuer/                 # University app: local server (server.js) + page (public/)
│   └── verifier/               # Recruiter app: static page (index.html, main.js, core.js), built into dist/
├── samples/
│   ├── diplomas/               # 12 fictitious diploma PDFs (FICTITIOUS - SPECIMEN): the class
│   ├── diplomas-b/             # group B: a class of 10 of another department (second demo)
│   ├── late-graduate/          # diploma-13.pdf and diploma-24.pdf: issued individually after their class
│   ├── tampered/               # a 1-byte modified PDF and modified proofs (scenarios 2 and 6)
│   └── proofs/                 # example.json; <net>/batch-<id>/: one proof per PDF + tree.json
├── experiments/
│   ├── consensus/              # block time, confirmation delay, CPU (scripts + CSV)
│   ├── gas/                    # gasUsed: single vs. batch (scripts + CSV + chart)
│   └── resilience/             # protocols, commands, logs, screenshots
├── docs/
│   ├── GUIDE.md                # this file
│   ├── bibliography.md         # Blockcerts, EBSI, ≥ 3 scientific references
│   ├── stride.md
│   ├── demo/demo.mp4           # demo video: the 8 validation scenarios on Clique, French voice-over
│   └── screenshots/            # admin.peers, sync, RPC filter, contract, apps/ (issuance on PoW and Clique)
├── tools/demo/                 # records the demo video (headless Chrome, voice-over) and assembles it
├── hardhat.config.js
├── package.json
└── .env.example                # key folder and account names — NEVER commit .env
```

---

## 3. Prerequisites and versions

| Tool | Version | Notes |
|---|---|---|
| Docker + Docker Compose | recent (Docker Engine 24+ recommended) | One container per node; also used by `scripts/create-accounts.sh` |
| **Geth** | **1.11.6** (Docker image `ethereum/client-go:v1.11.6`) | PoW (Ethash) was removed in 1.12 and Clique in 1.14. 1.11 is the last version that supports both. |
| Node.js | 22 or newer (developed on 24.11.1) | The Hardhat engine (EDR) needs Node 22. The RPC filter alone runs on Node 20. |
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
cp .env.example .env        # optional; only to change the key folder or account names
npm run compile
npm test
```

> [!WARNING]
> `scripts/create-accounts.sh --force` deletes the existing keys. Never use it on a machine whose keys control a deployed contract.

`scripts/create-accounts.sh` creates 5 accounts (`university-signer`, `ministry-signer`, `university-issuer`, `ministry-admin`, `outsider`) with the Geth 1.11.6 image. Each gets a random password in `keys/<name>/password.txt`. It refuses to overwrite existing accounts unless run with `--force` (which loses the old keys: never use it once a contract is deployed).

**The 4 other multisig owners** (`ministry-2`, `ministry-3`, `university-2`, `university-3`) are created with the **safe mode** `npm run accounts:missing` (`scripts/create-accounts.sh --missing`). It creates **only the keys that do not exist yet**, never touches an existing key, keeps every existing address of `config/accounts.json` unchanged, adds the new addresses, and stops if an address no longer matches its key. Running it again changes nothing. The 6 owners of the multisigs are therefore `ministry-admin`, `ministry-2`, `ministry-3` (Ministry) and `university-issuer`, `university-2`, `university-3` (University). The genesis files are not affected: they only read the signers and the funded accounts, and the new owners get their gas from `ministry-admin` in `deploy.js`.

**Never commit `keys/` or `.env`.** Compile, tests and the `hardhat`/`localhost` networks work without any keys.

**Sharing keys (one person creates, the other receives).** Only the machine that ran `accounts:create` (and `accounts:missing`) has `keys/`. Send the folder to your teammate as an encrypted zip or through a password manager, **never through Git**. The teammate must **not** run the script, not even `--missing` (it would create different accounts that no longer match `config/accounts.json`). Scripts should pick accounts by name with `getWallet("ministry-admin", provider)` from `config/load-keys.js`, not by position. On `pow`/`clique`, `getSigners()` order is admin, issuer, outsider; if any key is missing the list is empty.

Shared interfaces fixed on Day 0: `contracts/ICertificateRegistry.sol` (version 3: multisig and `markIssuerCompromised`; since version 2, `verify` takes the issuer, see §5), `samples/proofs/example.json`, `deployments/example.json`, `config/networks.json`, `config/accounts.json`. `scripts/make-example-proof.js` regenerates the example proof.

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
| Consensus parameters | `difficulty` (genesis `0x16e360` = 1,500,000, about hash rate x 13 s; it adjusts on its own, so the start and end values are recorded with every measurement) | `period: 5` s, `epoch: 30000` |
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

> [!WARNING]
> `init.sh --force` erases the existing chain. Use it only on a new clone, never on a machine that already holds a deployed chain.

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
# Regenerate after a change in config/accounts.json: node network/clique/scripts/make-genesis.js (then init.sh --force)
```

**On Windows (Git Bash).** `init.sh`, `start.sh` and `stop.sh` work as they are, with Docker Desktop. `connect-peers.sh` and `snapshot.sh` do not: Git Bash rewrites the Linux paths `/data/geth.ipc` and `/tmp/...` that they pass to `docker exec` and to Node. Run those two in WSL, or query the nodes directly with path rewriting turned off for that one command, for example:

```bash
MSYS_NO_PATHCONV=1 docker exec clique-university geth attach --exec 'admin.peers.length + " " + eth.blockNumber' /data/geth.ipc
```

The peers do not need `connect-peers.sh` after a restart (`config.toml` reconnects them). Chain data copied from another machine works as it is (`network/<net>/data/`, never committed); check it with `node scripts/check-deployment.js <net>`.

**PoW notes**
- The first start takes about 40 s: each miner builds its Ethash DAG before the first block.
- The Verifier node does **not** mine, in both networks: it only receives and checks blocks.
- PoW mining needs no key on the node, so the signer keys are **not** imported; the University and Ministry nodes only use the signer *addresses* as reward accounts.
- **Fixed node identities:** each node uses a committed key from `network/pow/nodekeys/` (`--nodekey`), so the `enode` URLs are the same on every machine. These keys only identify a node to its peers: they control no funded account and no role, so committing them is safe (never fund or grant a role to their addresses). A fresh clone connects with no extra step.
- Geth 1.11 ignores `static-nodes.json`; `config.toml` (`P2P.StaticNodes`) is what reconnects the peers after a restart. `static-nodes.json` is kept as a readable list. `connect-peers.sh` only calls `admin.addPeer` (useful right after the first start).
- `genesis.json`: chainId 42, difficulty `0x16e360` (1,500,000; set from the measured hash rate so blocks come every ~10 s, see `experiments/conditions.md`), gas limit 30M, forks up to London (no Shanghai, so no `PUSH0`), 1000 ETH pre-funded to `ministry-admin`, `university-issuer` and `outsider` (the outsider needs gas to send test traffic and to show a rejected issuance).

**Clique notes**
- **2 signers only:** University and Ministry (`extraData` of block 0, generated by `scripts/make-genesis.js` from `config/accounts.json`). The Verifier is a read-only node: it never signs, has no key mounted, no unlocked account and no published port.
- Signer keys: `keys/<name>-signer` is mounted read-only at `/signer` on the two signer nodes and unlocked at start (`--unlock`, `--password`). `--allow-insecure-unlock` is required because Geth refuses to unlock an account while HTTP is enabled; the `eth` API can still use the unlocked key (`eth_sendTransaction`, `eth_sign`), so anything that reaches a signer's RPC can make the node sign. This is acceptable because the RPC is bound to `127.0.0.1`, the signer accounts start with no ETH and hold no role (they collect small transaction tips over time, so they can eventually pay gas, but a transaction sent from them has no special rights), `eth_sign` adds a fixed prefix so it cannot forge a block seal, and the RPC filter only ever points to the Verifier. The keys are never committed.
- **Clique signing rule:** a signer may sign at most 1 block out of every `floor(N/2)+1` consecutive blocks. With N = 2 signers the two must alternate, so if one stops, the other signs one more block and block production **halts** (the `Block sealing failed ... signed recently` warning). Reads keep working on every node. Production resumes when the other signer comes back. This is a liveness limit, not a safety one (see §10.3).
- Fixed node identities in `network/clique/nodekeys/` (new keys, not the PoW ones); `scripts/make-enodes.js` derives `static-nodes.json` and `config.toml` from them. Same rules as PoW: they control no funded account and no role.
- `genesis.json`: chainId 43, `period` 5, `epoch` 30000, difficulty `0x1`, gas limit 30M, forks up to London, 1000 ETH to `ministry-admin`, `university-issuer`, `outsider` (signers need no initial funds in Clique).

### 4.4 Check connectivity and sync (evidence)

`network/pow/scripts/snapshot.sh` and `network/clique/scripts/snapshot.sh` query the 3 nodes at the same instant and print peers, syncing (`currentBlock/highestBlock` while syncing), latest block number and hash. They retry until the three agree. The Clique one also prints `clique.getSigners()`.

Evidence: PoW `docs/screenshots/pow/sync-check.png`; Clique [`docs/screenshots/clique/sync-check.png`](screenshots/clique/sync-check.png) (output of `snapshot.sh`: same block number and hash on the 3 nodes, 2 peers each, signers = University + Ministry).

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
- **`eth_call` only to the registry** (env `ALLOWED_CALL_TO`, comma list of addresses): once set, `eth_call` must target the CertificateRegistry, with only `to` and `data` and an optional block tag. A call without `to` (which would run arbitrary code on the Verifier), a call to another address, or one with state overrides gets `-32602` and is not forwarded. The call object is rebuilt with known keys only, like the request. `start.sh` sets it from `deployments/<net>.json` (`REGISTRY_ADDRESS` in the compose file). Before the contract is deployed it is empty, so the restriction is off. `check.sh` then also checks that a call to another address is refused.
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

`contracts/CertificateRegistry.sol` implements `contracts/ICertificateRegistry.sol` with OpenZeppelin 5 `AccessControlDefaultAdminRules` + `MerkleProof` (Solidity 0.8.24, `evmVersion: paris`). **Version 3 (multisig).** The admin is the **Ministry multisig** and the issuer is the **University multisig**: two copies of `contracts/MultiSig.sol`, a 2-of-3 wallet (5.5). The constructor takes the admin (`constructor(adminDelay, initialAdmin)`), and the **deployer gets no role**. The deploy script deploys both multisigs and the registry, then grants `ISSUER_ROLE` to the University multisig through a Ministry proposal approved by 2 owners. The Ministry can manage issuers but **cannot issue** itself, and neither institution can act with one key.

> **Interface v2 (security review).** The Day 0 interface stored single diplomas by hash only, so one issuer could "squat" another issuer's hash (see 5.2). Version 2 stores them per **(issuer, hash)**, so `verify(certHash)` became **`verify(issuer, certHash)`**, and adds the error `EmptyBatch`. `verifyBatch`, the events and the JSON proof format are unchanged.

> **Interface v3 (multisig).** Adds `markIssuerCompromised(issuer, since)`, `compromisedSince(issuer)`, the event `IssuerCompromised` and the errors `InvalidReason`, `InvalidSince`, `IssuerIsCompromised`. The constructor gets a second argument (the admin). Revocation reasons are now limited to four codes. The signatures of `issue`, `issueBatch`, `revoke`, `revokeFromBatch`, `verify` and `verifyBatch` and the JSON proof format are **unchanged**, so the apps do not change.

### 5.1 Interface

```solidity
enum Status { Unknown, Valid, Revoked }

bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");

// --- Issuance (ISSUER_ROLE) ---
function issue(bytes32 certHash) external;                        // reverts if the caller already issued it
function issueBatch(bytes32 merkleRoot, uint32 size)
    external returns (uint256 batchId);                           // ids start at 1

// --- Revocation: ISSUER_ROLE and the ORIGINAL issuer ---
function revoke(bytes32 certHash, string calldata reason) external;   // reason: corrected | fraud | error | withdrawn
function revokeFromBatch(uint256 batchId, bytes32 certHash,
                         bytes32[] calldata proof, string calldata reason) external;

// --- Compromised issuer (DEFAULT_ADMIN_ROLE = Ministry multisig) ---
function markIssuerCompromised(address issuer, uint64 since) external;
function compromisedSince(address issuer) external view returns (uint64);   // zero = never marked

// --- Verification (view: no transaction, no gas) ---
function verify(address issuer, bytes32 certHash) external view
    returns (Status status, address issuer_, uint64 issuedAt, string memory reason);
function verifyBatch(uint256 batchId, bytes32 certHash, bytes32[] calldata proof)
    external view
    returns (Status status, address issuer, uint64 issuedAt, string memory reason);

// --- Events ---
event CertificateIssued(bytes32 indexed certHash, address indexed issuer);
event BatchIssued(uint256 indexed batchId, bytes32 merkleRoot, uint32 size, address indexed issuer);
event CertificateRevoked(bytes32 indexed certHash, address indexed revokedBy, string reason);
event IssuerCompromised(address indexed issuer, uint64 since);

// --- Deployment ---
constructor(uint48 adminDelay, address initialAdmin);
// adminDelay: seconds an admin handover must wait (deploy.js: 3 days); initialAdmin: the Ministry multisig
```

Public storage, readable with a plain `eth_call`:

| Getter | Content |
|---|---|
| `certificates(issuer, certHash)` | block timestamp at which `issuer` issued `certHash` individually (zero if never) |
| `batches(batchId)` | `merkleRoot`, `issuer`, `issuedAt`, `size` (zero root = unknown id) |
| `batchCount()` | number of batches, i.e. the id of the last one |
| `revocations(issuer, certHash)` | `revoked`, `reason`, in **that issuer's** revocation list |
| `compromisedSince(issuer)` | date from which this issuer's diplomas read as `Revoked` "issuer-compromised" (zero if never marked) |
| `defaultAdmin()`, `defaultAdminDelay()`, `pendingDefaultAdmin()` | the one admin, the handover delay, a pending handover |

Custom errors: `AlreadyIssued`, `EmptyRoot`, `EmptyBatch`, `UnknownCertificate`, `AlreadyRevoked`, `NotOriginalIssuer`, `InvalidProof`, `AdminCannotBeIssuer`, `InvalidReason`, `InvalidSince`, `IssuerIsCompromised`, plus OpenZeppelin's `AccessControlUnauthorizedAccount(account, role)` for a missing role and `AccessControlEnforcedDefaultAdminRules` / `AccessControlEnforcedDefaultAdminDelay` for the admin rules.

### 5.2 Rules

- **Roles:** `initialAdmin` (the Ministry multisig) gets `DEFAULT_ADMIN_ROLE` only, the deployer nothing. `issue`, `issueBatch`, `revoke` and `revokeFromBatch` need `ISSUER_ROLE`. Only the admin grants or removes `ISSUER_ROLE`. **An account can never hold both roles** (`AdminCannotBeIssuer`).
- **One admin, slow handover:** there is exactly one admin; `grantRole(DEFAULT_ADMIN_ROLE, …)` is refused. Handing the role over takes two steps, `beginDefaultAdminTransfer(new)` then `acceptDefaultAdminTransfer()` by the new account, and the second step only works after the delay (**3 days**, D13). The current admin can `cancelDefaultAdminTransfer()` meanwhile. With the multisig, begin, accept and cancel each need a proposal approved by 2 owners.
- **Every record is per issuer:** single diplomas, batches and revocations. One institution can never take over, block or revoke another institution's diploma.
  - **Hash squatting is impossible:** if university B copies university A's hash (for example from A's pending transaction) and issues it first, A can still issue it, and `verify(A, hash)` only ever shows A's record.
  - The verifier must therefore say **which issuer** it checks. The verifier app takes it from its list of known issuers or from the JSON proof (§7.2). Checked against the wrong issuer, a diploma is `Unknown`.
- **No double issuance by the same issuer:** an issuer can never issue the same hash individually again, even after revoking it (`AlreadyIssued`). A corrected diploma is a new PDF, so it has a new hash.
- **Batches are immutable:** a root is never replaced. A zero root (`EmptyRoot`) and a size of 0 (`EmptyBatch`) are rejected. Batch ids start at **1**. Late graduates are issued **individually** or in a **new batch**. `size` is not checked against the tree.
- **Revocation targets one diploma**, never a whole batch. For a batch diploma, `revokeFromBatch` checks the Merkle proof against the root **stored on-chain**.
- **Only the original issuer can revoke**, and it must still hold `ISSUER_ROLE`. Even a stolen ADMIN key cannot revoke another institution's diplomas. If an issuer is compromised, the admin calls `markIssuerCompromised` (below), and the thief can neither issue nor revoke.
- **Compromised issuer.** `markIssuerCompromised(issuer, since)` is admin-only and does two things in one transaction: it removes `ISSUER_ROLE` and saves `since`. From then on, every diploma of this issuer (single or batch) with `issuedAt >= since` is returned as `Revoked` with the reason `"issuer-compromised"`. Older diplomas do not change. `since` cannot be zero or in the future (`InvalidSince`). The admin can call it again to **correct the date** (earlier to catch more, later to catch fewer). That address **can never get `ISSUER_ROLE` again** (`IssuerIsCompromised`): the University continues with a new address. A normal revocation keeps its own reason, even if the diploma is also inside the doubtful period. Diplomas that the University issued legitimately after `since` are also marked: they must be issued again by the new issuer address.
- **Within one issuer**, a hash revoked once is revoked everywhere that issuer published it (individually and in all of its batches).
- **The reason** is both emitted in the event (traceability) and stored, so the verifier reads it with a plain `eth_call`. A second revocation is rejected (`AlreadyRevoked`) and the first reason is kept. **The reason must be one of four codes (`corrected`, `fraud`, `error`, `withdrawn`)**, otherwise the call reverts with `InvalidReason`. This keeps names and other personal data out of a public, permanent record, and keeps `"issuer-compromised"` reserved for the contract.
- **Corrections** = revoke the old hash (reason: `corrected`) + issue the new PDF.
- **Order of checks:**
  - `revoke`: role, then `InvalidReason`, then `UnknownCertificate` (the caller never issued it), then `AlreadyRevoked`.
  - `revokeFromBatch`: role, then `InvalidReason`, then `UnknownCertificate` (unknown batch id), then `NotOriginalIssuer`, then `InvalidProof`, then `AlreadyRevoked`.
- **Verification never reverts:**

| Call | Unknown | Valid | Revoked |
|---|---|---|---|
| `verify(issuer, h)` | `issuer` never issued `h` individually | issued, not in the issuer's revocation list | in the issuer's revocation list (+ reason), **or** issued at or after the issuer's compromise date (`"issuer-compromised"`) |
| `verifyBatch(id, h, proof)` | unknown `id` **or** wrong proof | proof matches the stored root, not revoked | proof matches, in the batch issuer's list (+ reason), **or** the batch was issued at or after the compromise date |

For `Unknown`, `issuer`, `issuedAt` and `reason` are all zero or empty.

### 5.3 Tests (Hardhat network)

`test/CertificateRegistry.test.js`. Trees are built with `@openzeppelin/merkle-tree` (`StandardMerkleTree`, type `["bytes32"]`).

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

Extra cases: revocation by a non-original issuer rejected · `revokeFromBatch` with a wrong proof or an unknown batch rejected · revoking one batch diploma leaves the others valid · ADMIN grants/revokes `ISSUER_ROLE` · only the admin manages roles · events emitted with the right arguments · batch ids start at 1.

Additional cases: the admin cannot issue · an empty root and an empty batch are rejected · a double revocation is rejected · a revoked hash is never re-issued by its issuer · two issuers with the same hash in their batches stay independent · `samples/proofs/example.json` verifies on-chain.

Security review: hash squatting (an issuer can still issue a hash another issuer published first; checking against the wrong issuer gives `Unknown`; revocations of a shared hash stay separate) · admin safety (exactly one admin and the delay; two-step handover only after the delay; a pending handover can be cancelled; one account can never be admin and issuer).

Version 3 (`test/Governance.test.js`, with the real multisigs as in `deploy.js`, and `test/MultiSig.test.js`):

| Group | Cases |
|---|---|
| One key alone cannot, two keys can | issue · revoke · add a university · replace an owner · the University multisig cannot manage roles and the Ministry multisig cannot issue |
| Multisig rules | the same owner approving twice, an outsider, a second execution, a failed call (original error returned, nothing marked executed) · take back an approval · bad owners at deployment · `replaceOwner` only through the multisig, never back to a replaced address |
| Lost key | the two others replace it, then revoke an **old** diploma; the University address does not change |
| Stolen key | its approval no longer counts after the replacement |
| Two stolen keys | the fakes (single and batch) become `Revoked` "issuer-compromised", older diplomas stay `Valid`; a normal revocation keeps its reason; the date can be corrected |
| `markIssuerCompromised` | a compromised address never gets the role again · zero or future date rejected · admin only, event emitted |
| Revocation reasons | the four codes pass; any other (even `issuer-compromised` or empty) is `InvalidReason`, for `revoke` and `revokeFromBatch` |
| Admin handover | begun by the Ministry multisig, refused before 3 days, cancellable |

```bash
npx hardhat test                       # 62 tests (31 registry + 17 governance + 12 multisig + 2 shared-interface checks)
REPORT_GAS=true npx hardhat test       # hardhat-gas-reporter
npx hardhat coverage                   # solidity-coverage
```

### 5.4 Deployment

```bash
npx hardhat run scripts/deploy.js                     # hardhat network: test signers, nothing saved
npx hardhat run scripts/deploy.js --network pow       # needs keys/ (see Getting started)
npx hardhat run scripts/deploy.js --network clique
```

On `pow`/`clique`, `scripts/deploy.js` (version 3):

1. **Checks first, sends nothing if a check fails:** `deployments/<network>.json` must not exist (it is **never overwritten**), and the six owner keys must exist in `KEYS_DIR` (`ministry-admin`, `ministry-2`, `ministry-3`, `university-issuer`, `university-2`, `university-3`), otherwise it stops with a message that lists the missing ones and names the safe mode (`scripts/create-accounts.sh --missing`). **All six** keys must match `config/accounts.json`.
2. `ministry-admin` sends 0.1 ether to each of the 4 new accounts for gas.
3. It deploys the Ministry multisig, the University multisig and the registry (`initialAdmin` = Ministry multisig, handover delay **3 days**). The deployer is one of the Ministry owners but has no role in the registry.
4. `ministry-admin` proposes `grantRole(ISSUER_ROLE, University multisig)` and `ministry-2` approves it, which runs it. Each transaction waits for **3 confirmations**, because neither network has finality (D10).
5. The result is written to `deployments/<network>.json`. The `address` field is the **registry** (the RPC filter reads it); the two multisig addresses are added:

```json
{ "network": "clique", "chainId": 43, "address": "0x…", "ministryMultisig": "0x…",
  "universityMultisig": "0x…", "deployBlock": 12, "deployer": "0x…",
  "adminDelay": 259200, "deployedAt": "2026-01-15T10:30:00.000Z" }
```

`scripts/lib/multisig.js` has the reusable `propose`, `approve`, `readProposal` and `encodeCall` functions, for the scripts and later the apps. The four new owner keys were created with `npm run accounts:missing` (see Getting started), and version 3 is **deployed on `pow` and `clique`** (below).

**Deployed, version 3** (2026-12-25, deployer `ministry-admin` `0x2881cFa845743be83b15A5D91e730B3559462F59`, no role in the registry, handover delay 259,200 s). The addresses differ between the networks, because `ministry-admin` had already sent a different number of transactions on each chain (on Clique, also the separate test registry of the version 2 gas check):

| Network | Ministry multisig | University multisig | Registry (`address`) | Blocks (Ministry ms, University ms, registry) |
|---|---|---|---|---|
| PoW (42) | `0xBA16d1Fc860d20D192Bbe08adb3A5A35990844A4` | `0x44cCD1112083F2Ea5fE43ebf5a70817a9368300A` | `0x4fa05C979D93B744976de080C308db893B5eA972` | 1195, 1198, 1202 |
| Clique (43) | `0x4fa05C979D93B744976de080C308db893B5eA972` | `0xb5a6d4894123Cdbc684709F675D886E5B7687A8B` | `0x5E5903Bcb2de9Cd30AE8126Ab2896288c43E2ef9` | 1901, 1904, 1907 |

Deployment gas (same on both): multisig 1,031,883 each, registry 1,884,596 (version 2: 1,678,120). Each network received 4 transfers of 0.1 ether (the four new owners), then the Ministry proposal `grantRole(ISSUER_ROLE, University multisig)` approved by `ministry-admin` and `ministry-2`.

Read with `node scripts/check-deployment.js <net>` (no key, no transaction; registry through the RPC filter, multisig owners through the University RPC): the admin is the Ministry multisig, the University multisig has `ISSUER_ROLE`, `ministry-admin` and `university-issuer` have **no role**, and both multisigs have the expected three owners, all matching `config/accounts.json`. After the restart, `check.sh` ends with `ALL CHECKS PASSED` on both networks, and `snapshot.sh` was OK before the deployment. At deployment no diploma was issued (`batchCount()` was 0); the diplomas issued afterwards are listed in §12. The 62 contract tests still run on the Hardhat network only. Evidence (version 3): `docs/screenshots/contract/<net>-deploy-v3.txt`, `<net>-state-v3.txt` and `docs/screenshots/rpc-filter/<net>-check-after-deploy-v3.txt`.

**Version 2** (kept as history): `0x65f4dab8C64110BD5ba8B49e856561AD3ac0B3D9` on both networks (PoW block 1176, Clique block 1840). Its deployment files are in `deployments/old/<net>-v2.json` and its evidence in the files without the `-v3` suffix. That version is no longer used.

On the `hardhat` and `localhost` networks it uses the first six test signers (in the order of the owner names above), waits for 1 confirmation and only prints the result: no file is written.

**After deploying**, restart the network (`network/<net>/scripts/stop.sh` then `start.sh`): `start.sh` reads the address from `deployments/<net>.json` and the RPC filter then only lets `eth_call` reach the registry (§4.5). Then run `network/rpc-filter/check.sh <net>`.

### 5.5 The multisig

`contracts/MultiSig.sol` is small on purpose (about 180 lines, mostly comments). One contract, deployed twice.

- **3 owners, 2 approvals.** Owners are different and not zero.
- `propose(target, data)`: only an owner. The proposal counts as the first approval.
- `approve(id)`: only an owner, once per owner. When 2 **current** owners have approved, the call **runs at once**, from the multisig's address.
- `cancelApproval(id)`: an owner takes its approval back, until the call has run.
- `replaceOwner(old, new)`: only the multisig can call it, so it needs a proposal with 2 approvals. A replaced address can **never return** as an owner.
- **Approvals of a replaced owner no longer count.** Approvals are stored per address, but only the 3 current owners are counted. A stolen key's pending approvals die with the replacement.
- **A proposal runs once.** It is marked as executed **before** the external call. If the call fails, the whole transaction reverts (mark and approval are undone) and the **original error** of the target is returned.
- **No ether:** no `receive`, no payable function, calls always with value 0.
- An event for each action: `Proposed`, `Approved`, `ApprovalCancelled`, `Executed`, `OwnerReplaced`.

The registry sees the multisig's **address** as the caller, so replacing a key does not change the University's or the Ministry's address: old diplomas stay attached to the same issuer.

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

The tree builder rejects **duplicate hashes** within a batch, and names the files that are the same. It also rejects an empty folder.

**Tooling** (`merkle/lib.js`, shared by the scripts, the tests and later the apps; everything except reading files also works in a browser):

| Function | Does |
|---|---|
| `hashFile`, `hashFolder` | SHA-256 of a PDF as `bytes32`; every `.pdf` of a folder, sorted by name |
| `buildTree(entries)` | `StandardMerkleTree.of(..., ["bytes32"])`; refuses an empty list and duplicates |
| `makeProof`, `makeProofs` | one JSON proof per diploma, in exactly the format of `samples/proofs/example.json` (§7.1) |
| `checkProof` | the PDF hash equals `certHash`; `chainId`, `contractAddress` and `issuer` equal **our** config (the file is never trusted) |
| `verifyDiploma` | the checks, then `verify(issuer, hash)` or `verifyBatch`; a network error is thrown, never turned into a status |
| `explainError` | contract errors (also through the multisig) and network errors in plain words |

```bash
node merkle/build-tree.js samples/diplomas    # offline: prints each file and its hash, then the root; sends nothing
```

For the 12 sample diplomas the root is `0x5e7ecc22af8f80e3daf23cf86a7195c2f07e1f73170f41dcc98033741c40a7e6`. The PDFs were made by `node scripts/make-diplomas.js` (pdf-lib, invented names, "FICTITIOUS - SPECIMEN" on every page, no logo, no signature). It refuses to run if a PDF exists, because a new PDF would have a new hash. `.gitattributes` marks `*.pdf` as binary so that Git never changes their bytes.

---

## 7. Applications: issuance and verification

**Stack:** JavaScript (Node.js + ethers.js v6), chosen for consistency with Hardhat, browser-native SHA-256 (WebCrypto) and a single language across the team.

### 7.1 Issuance (University)

The issuer in the registry is the **University multisig**, so no single key can issue. Every script **proposes** a registry call as one owner (`--as`, default `university-issuer`), and a **different** owner approves it with `scripts/approve.js`. The second approval runs the call. `--approve-with <owner>` does both on one machine, for a demo only.

```bash
node scripts/issue.js <pdf> --network <net>                        # one diploma: propose issue(hash)
node scripts/issue-batch.js <folder> --network <net>               # a class: propose issueBatch(root, size)
node scripts/revoke.js <pdf> --reason <code> --network <net> [--proof <proof.json>]
node scripts/approve.js <id> --as university-2 --network <net> [--pdfs <folder> | --pdf <file>]
node scripts/issue-batch.js --proofs-for <batchId> --network <net> [--pdfs <folder>]   # rebuild proofs
```

`<net>` is `pow`, `clique` or `localhost`. Transactions go to the University node and wait for **3 confirmations** on `pow`/`clique` (D10), 1 on `localhost`. Owner keys are picked **by name** with `getWallet` and checked against `config/accounts.json`; on `localhost` the test accounts are used, in the order of `deploy.js`.

- **Checked before anything is sent.** Each call is first simulated as the multisig (`eth_call` with `from` = University multisig). A call that would fail (`AlreadyIssued`, `AlreadyRevoked`, `UnknownCertificate`, `InvalidReason`…) stops the script with a clear message, so no useless proposal is created. The reason must be `corrected`, `fraud`, `error` or `withdrawn`.
- **The approver sees and checks what it signs.** `approve.js` decodes the proposal (`issueBatch(root 0x…, 12 diplomas)`, `revoke(0x…, "fraud")`…). For a batch, `--pdfs` is required: the root rebuilt from those PDFs must equal the proposed root, otherwise it **refuses**. For one diploma, `--pdf` checks the hash. A proposer cannot approve its own proposal, and a proposal that does not target the registry is refused.
- **The tree is saved before sending.** `issue-batch.js` writes `samples/proofs/<net>/pending/<root>.json` before proposing. The run that executes the batch reads `batchId` from the `BatchIssued` event and writes one proof per PDF into `samples/proofs/<net>/batch-<id>/`, plus `tree.json`. **Existing proofs are never overwritten** (an identical one is kept). After a problem, `--proofs-for <batchId>` rebuilds them from the saved tree or from `--pdfs`.
- **Revocation** targets one diploma: `revoke` for a diploma issued individually, `revokeFromBatch` when `--proof` gives its JSON proof (checked against our config first).
- Contract errors are explained in plain words, including those returned through the multisig.

One JSON proof per diploma (format fixed on Day 0, `samples/proofs/example.json`). `issuer` is the University multisig:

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

**Issuer app** (`apps/issuer/`, `npm run app:issuer`, http://127.0.0.1:8091). A small Node server runs on the University machine and serves one page. The page picks the PDFs; the **server** hashes them and proposes or approves with the same code as the scripts (`scripts/lib/issuance.js`). The owners' keys stay in `keys/` on disk and are read by name: they never reach the browser.

1. Choose the network and **who you are** (only the owners whose key is on this machine are listed).
2. **Issue:** a whole class (one Merkle root) or one diploma. *Check files* shows each file with its SHA-256 and the root, without sending anything. *Propose* saves the tree, then creates the proposal.
3. **Proposals:** every proposal of the University multisig, decoded, with its approvals. A second owner must select the **same PDFs** (the same PDF for one diploma: the app refuses to approve without it) and clicks *Check and approve*: the server rebuilds the root (or the hash) and refuses if it differs from the proposal. The proposer cannot approve its own proposal. When a class runs, the 12 proofs are written to `samples/proofs/<net>/batch-<id>/` and listed for download.
4. **Revoke:** a PDF, its proof for a class diploma, and one of the four reasons.
5. **Proofs:** the proofs of every batch issued from this machine, one link per graduate.

A server that can sign must not be usable by other web sites open in the same browser. So it listens on `127.0.0.1` only; every request must have the `Host` `127.0.0.1:<port>` or `localhost:<port>` (no DNS rebinding); a `POST` must be JSON and come from this page (`Origin` absent or equal to the server), otherwise 403 or 415. Only PDF file names are accepted, and temporary folders never appear in messages. On `pow`/`clique` each action waits for 3 confirmations, so it can take a minute.

### 7.2 Verification (Recruiter)

```bash
node merkle/verify-proof.js <pdf> [proof.json] --network <net> [--issuer <address>]
```

Read only: no key, no transaction, no gas. On `pow` and `clique` it talks **only** to the RPC filter of the Verifier (`verifierFilter` in `config/networks.json`), and checks first that the node is on the expected chain.

1. The PDF is hashed locally (the file is never sent anywhere).
2. With a proof: the hash must equal `certHash`; `chainId`, `contractAddress` and `issuer` must equal **our** `config/` and `deployments/` files. The known issuer is `universityMultisig` of `deployments/<net>.json`. If a check fails, nothing is called.
3. Without a proof: `verify(issuer, hash)`, issuer = the University multisig (or `--issuer`). With a proof: `verifyBatch(batchId, hash, proof)`. The **root is the one stored in the contract**; the root written in the file is only compared and reported, never used.
4. Result: **VALID** · **REVOKED** (+ reason) · **UNKNOWN / INVALID** (+ why), with the issuer and the date. Exit code 0, 1, 2 (usage), or **3 for a network error**, which is always shown as an error and never as "invalid".

**Verifier app** (`apps/verifier/`). A static page: `npm run build:apps` bundles `apps/verifier/main.js` with `merkle/lib.js` and ethers (esbuild) into `dist/app.js`, and writes `dist/config.js` from `config/networks.json` and `deployments/` (for each network: the filter URL, the registry, the known issuer). `npm run app:verifier` serves it on http://127.0.0.1:8090; any static web server would do.

1. Choose the network, the PDF (hashed **in the browser**, never uploaded) and, for a class diploma, its JSON proof. Without a proof, choose the issuer (the University multisig).
2. *Verify* checks the node's chain id, then runs the same `verifyDiploma` as `verify-proof.js`: the proof against our config, then `verifyBatch` (root read from the contract) or `verify(issuer, hash)`. Only `eth_chainId` and `eth_call` to the registry are sent, to the RPC filter only.
3. The result: **VALID** (green), **REVOKED** with the reason (amber), **UNKNOWN / INVALID** with the reasons (red), or **NETWORK ERROR** (grey), which says that nothing can be concluded and is never a verdict on the diploma. It shows the SHA-256, the issuer (name and address), the date and the root read on chain.

Not done: asking **two** nodes and comparing the answers. Only the Verifier has a public filter in our networks, so the page trusts that one node (§14).

### 7.3 Tests

`test/merkle.test.js`: 29 tests on the Hardhat network, with the 12 sample diplomas, the same code as the scripts and the version 3 deployment.

| Group | Cases |
|---|---|
| `merkle/lib.js` | `abi.js` matches the compiled contracts · SHA-256 of a file · empty list and duplicates (files named) rejected · proofs in exactly the `example.json` format |
| Batch of 12 | issued as batch 1, 12 proofs written · **all 12 Valid** · rejected: **modified PDF**, **modified proof**, **another student's proof**, **wrong chainId**, **wrong contract address**, unknown issuer, a forged root in the file, unknown batch · a revoked diploma reads Revoked with its reason, the other 11 stay Valid |
| One diploma | Valid with `verify(issuer, hash)`, Unknown for another issuer, Revoked after `revoke` |
| Two owners | one approval issues nothing · a non-owner cannot propose · the proposer cannot approve · wrong PDFs or wrong folder refused by the approver · a failing call is stopped before any proposal · invalid reason refused by the script and the contract · a registry error returned through the multisig is explained |
| Files | tree saved before sending, even if the proposal fails · a proof is never overwritten · `--proofs-for` rebuilds identical proofs |
| Errors | a network error is thrown, never Unknown or Invalid |

The whole flow was also run on a local `npx hardhat node`: batch, single, revocations, refusals and verification, and the read path through the real `filter.js` with `ALLOWED_CALL_TO` (only the registry is readable through it).

`test/apps.test.js`: 12 tests.

| Group | Cases |
|---|---|
| Verifier | config from `config/` and `deployments/` (filter URL, registry, known issuer) · the page bundles · VALID, REVOKED with its reason, INVALID (modified PDF, another student's proof), UNKNOWN, invalid JSON · a network error is ERROR · a node on another chain is refused |
| Issuer server | networks and available owner keys · preview of hashes and root, duplicates named · a class with two owners: tree saved before sending, the proposer cannot approve, 11 PDFs refused, no PDF refused, approval writes 12 proofs, a downloaded proof verifies VALID · one diploma issued then revoked, wrong PDF and wrong reason refused, re-issuing refused · another site's `Origin`, a non-JSON post and a foreign `Host` refused · an owner without key, a bad file name and paths outside the proofs refused · an unreachable node is a 502 network error |

**In a real browser.** Both pages were also driven in headless Chrome (DevTools protocol) on a local node: issuer check, propose, a refused approval with 11 PDFs, the approval by a second owner with the 12 proof links, a revocation proposed and approved; then the verifier gave VALID, REVOKED (fraud), UNKNOWN / INVALID for a modified PDF, another student's proof and a diploma never issued alone, and NETWORK ERROR for a network whose filter was down. This found two bugs, now fixed: the proposal list was reloaded 4 s after an approval and wiped the next owner's file selection, and *Verify* could run before a file chosen just before was read.

---

## 8. Variant B: public network (report only)

> **Not built.** Public deployment is out of the assignment's scope (section 5, "Déploiement public"). Like Variant C, it is a **design discussion** used for comparison in the report and as a future perspective.

**Idea:** the same contract on a public Ethereum network instead of our own nodes.

- **No member of the consortium runs the network:** it is maintained by the public Ethereum validator set (PoS).
- **Anyone can submit, but only known keys count:** diplomas would be accepted only from a key on a published **trusted issuers list**.
- **Anyone can verify** from any public node.

| Element | Design |
|---|---|
| Contract | Same `CertificateRegistry`, same Merkle convention |
| Issuer authorization | `ISSUER_ROLE`, plus the trusted issuers list (address → institution name) used by the verifier |
| Confirmation | A diploma would count as issued only once its block is **finalized** |
| Batches | Strongly preferred, since every transaction costs fees |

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

Measured on **version 3** with `reason = "withdrawn"`, in two ways: **a) direct** calls by the issuer (comparable with version 2) and **b) through the University multisig**, where every call is a proposal (`propose` by owner 1, then `approve` by owner 2, which runs the call). One by one means **one proposal per diploma**.

| Case | Sizes |
|---|---|
| N diplomas issued one by one (`issue()`) | 1, 10, 50, 100 |
| N diplomas as one Merkle batch (`issueBatch()`, first batch of a contract; the second is recorded too) | 1, 10, 50, 100 |
| `revoke()` and `revokeFromBatch()` of one diploma | at each N |

Source: `gasUsed` in the receipts, 10 runs per case on the Hardhat network (new contracts and new random hashes each run), plus a short check on Clique with **separate test contracts** (a multisig and a registry; 1 issue, a batch of 10, a batch of 100, all through the multisig). The official registry stayed untouched: `batchCount()` was 0 before and after. Commands, method, all tables and charts: `experiments/gas/README.md`. The version 2 results are kept in `experiments/gas/results/v2/`.

**a) Direct calls** (mean ± standard deviation over 10 runs):

| N | One by one: total | Batch (first): total | Batch: per diploma | Ratio |
|---:|---:|---:|---:|---:|
| 1 | 48,401 ± 5 | 93,526 ± 0 | 93,526.0 | 0.52 |
| 10 | 484,017 ± 12 | 93,525 ± 4 | 9,352.5 | 5.18 |
| 50 | 2,420,072 ± 30 | 93,524 ± 5 | 1,870.5 | 25.88 |
| 100 | 4,840,142 ± 43 | 93,525 ± 4 | 935.2 | 51.75 |

Version 3 costs the same as version 2 for issuing (differences of a few gas, from the random hashes). A revocation costs about 288 gas more (`revoke()`: 74,864 in version 2, 75,151 in version 3), consistent with the added check of the reason.

**b) Through the multisig** (propose + approve, mean of 10 runs, after one unmeasured first proposal; see Limits in `experiments/gas/README.md`):

| N | One by one: total | Extra over direct | Batch (first): total | Extra over direct | `revoke()` | `revokeFromBatch()` |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 254,148 | 205,747 | 323,968 | 230,442 | 334,876 | 392,105 |
| 10 | 2,541,475 | 2,057,458 | 323,968 | 230,443 | 334,877 | 495,802 |
| 50 | 12,707,420 | 10,287,348 | 323,967 | 230,443 | 334,877 | 554,184 |
| 100 | 25,414,731 | 20,574,590 | 323,967 | 230,442 | 334,874 | 582,111 |

- **One diploma issued through the multisig costs 254,148 gas, about 5.25 times the direct 48,401**: 149,281 for `propose` (which stores the call data) and 104,867 for `approve` (which also runs the call).
- **A batch costs a fixed extra of about 230,000 gas** whatever N (323,968 instead of 93,525 for the first batch), because a batch is one proposal. The saving of the batch is therefore even larger through the multisig: at N = 100, 25,414,731 gas one by one against 323,967 for one batch (ratio 78.4). Among the tested sizes the batch is cheaper from N = 10, as with direct calls.
- A revocation through the multisig costs about 260,000 gas more for `revoke()` and 314,000 to 499,000 more for `revokeFromBatch()`: the proof is part of the stored call data, so the extra grows with the proof length.
- **Clique**: the three cases are inside the Hardhat range (254,150 for one issue, 323,969 for a batch of 10, 306,869 for a batch of 100). Gas comes from the execution, not from the consensus.
- Verification is an `eth_call`: no gas for the recruiter, with or without the multisig.

Charts (`experiments/gas/charts/`): ![Total gas](../experiments/gas/charts/gas-total.svg) ![Gas per diploma](../experiments/gas/charts/gas-per-diploma.svg)

On our private network gas is not a financial cost (ether has no market value): it limits the work per block and reflects what every node stores. The multisig multiplies the gas of an issuance by about 5 (one by one) or adds a fixed 230,000 gas (batch), in exchange for the protection against one stolen or lost key (§5.5, §11). The real cost is still the nodes (§10.1).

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
| Forged diploma | Spoofing | Hash not on-chain → invalid; only `ISSUER` can write; tested (§5.3) |
| Hash squatting by another issuer | Spoofing / Denial of service | Records are per (issuer, hash) and `verify` takes the issuer (interface v2): a copied hash never blocks or replaces the real issuer's record; tested (§5.3) |
| Modified PDF | Tampering | Different SHA-256 → invalid |
| Issuer private key theft | Spoofing / Elevation | The University is a 2-of-3 multisig: **one stolen key can neither issue nor revoke**, and the honest owners replace it, which also cancels its pending approvals (tested). Remaining: with **2 stolen keys**, the thief issues fakes until the Ministry reacts; then `markIssuerCompromised` turns every diploma issued since the chosen date into `Revoked` "issuer-compromised" (tested, single and batch), and the address never gets the role again (§14) |
| Admin private key theft | Elevation of privilege | The Ministry is a 2-of-3 multisig: one key alone can do nothing. One admin only, two-step handover after a **3-day** delay that the Ministry can cancel; the admin can never hold `ISSUER_ROLE` and cannot revoke diplomas (tested). Remaining: with 2 stolen keys it can still grant `ISSUER_ROLE` to another account or call `markIssuerCompromised` on the real University (§14) |
| Lost key | Denial of service | The two other owners replace it with a proposal; the multisig address does not change, and old diplomas can still be revoked (tested). Remaining: 2 lost keys block that institution |
| Fraudulent issuance | Elevation of privilege | AccessControl; 2 approvals; verifier shows the issuer address; `markIssuerCompromised` |
| Unauthorized revocation | Tampering | Only the **original issuer**, still holding `ISSUER_ROLE`, can revoke; revocations stored per (issuer, hash); tested (§5.3) |
| Node unavailability | Denial of service | Each node has a full copy; reads keep working even if the chain halts |
| Synchronization problems | Tampering / DoS | Shared genesis, network ID, static peers; no finality in Clique → wait for confirmations |
| Unauthorized RPC access | Information disclosure / Elevation | RPC filter (allowlist, batch and body limits, per-IP rate limit, tested in `network/rpc-filter/`), no `admin/personal` over HTTP, no keys on the Verifier. **Bypass found and fixed:** `{"method":"eth_call","Method":"web3_clientVersion"}` passed the allowlist and was forwarded unchanged, and Geth (Go's JSON decoder matches keys case-insensitively) ran the blocked method (reproduced on the live network). The filter now rebuilds every item with only `jsonrpc`, `id`, `method` and `params` (and rejects `params` that is not an array or an `id` that is not a string, number or null), so extra keys never reach Geth; unit tests and `check.sh` cover it (`docs/screenshots/rpc-filter/bypass-before.txt`, `bypass-after.txt`). Real example: on a Clique signer the `eth` API can still use the unlocked key (`eth_sendTransaction`, `eth_sign`), so any process on the host (`127.0.0.1:9042/9043`) or on `clique-net` can make the node sign. Mitigations: RPC bound to `127.0.0.1`, signer accounts that start with no ETH, hold no role and have no special rights (tips accumulate slowly), and the filter must point **only** at the Verifier. Once the contract is deployed, `eth_call` can only target the registry (`ALLOWED_CALL_TO`, no arbitrary code, no state overrides) |
| Someone presents another person's genuine PDF | Spoofing | Out of the chain's reach → identity check by the recruiter |
| University + Ministry collusion | Tampering | Not prevented with 2 signers → more independent signers, public anchoring (future work) |

---

## 12. Validation scenarios

All 8 scenarios of the assignment were run on **both real networks** (25 December 2026), after the networks, the keys and the chain data were moved to a second machine (Windows 11, Docker Desktop, Git Bash). The University multisig issued the class of 12 (`samples/diplomas/`, one Merkle root), a late graduate individually (`samples/late-graduate/diploma-13.pdf`), and revoked diploma 05 (reason `fraud`). On **Clique** this was done with the **issuer app**, on **PoW** with the **scripts**, each time one owner proposing and another approving.

| Transaction (2 of 3 University owners) | PoW | Clique |
|---|---|---|
| Batch 1: the class of 12, one Merkle root `0x5e7e…a7e6` | block 1219 | block 2175 |
| `issue`: the late graduate (diploma-13) | block 1227 | block 2184 |
| `revokeFromBatch`: diploma-05, `fraud` | block 1235 | block 2193 |
| Batch 2: group B, 10 diplomas (`samples/diplomas-b/`), root `0xeab3…1704` | – | block 2266 |
| `issue`: group B's late graduate (diploma-24) | – | block 2278 |
| `revokeFromBatch`: diploma-18, `fraud` | – | block 2290 |

| # | Scenario | Result (PoW and Clique) | Evidence |
|---|---|---|---|
| 1 | Diploma issued by the University node, verified from the Verifier node | diploma-13 without proof: **VALID**, read through the Verifier's RPC filter | `docs/screenshots/apps/<net>-verify-proof.txt`, `clique-verifier-1-single-valid.png` |
| 2 | Modified PDF rejected | `samples/tampered/modified-diploma-03.pdf` (1 byte changed): **UNKNOWN / INVALID** | same, `clique-verifier-3-modified-pdf.png` |
| 3 | Revoked diploma identified | diploma-05 with its proof: **REVOKED**, reason `fraud` | same, `clique-verifier-6-revoked.png`, `pow-4-revoke.txt` |
| 4 | Unauthorized account cannot issue | `scripts/check-unauthorized.js` (eth_call): outsider, one University owner alone, a Ministry owner and the Ministry multisig refused (`AccessControlUnauthorizedAccount`); only the University multisig accepted. One approval alone issues nothing | `<net>-scenario4-unauthorized.txt`, `clique-issuer-2-proposed.png` |
| 5 | Batch diploma verified with its Merkle proof | diploma-03 + `samples/proofs/<net>/batch-1/diploma-03.json`: **VALID** | `<net>-verify-proof.txt`, `clique-verifier-2-batch-valid.png` |
| 6 | Modified Merkle proof rejected | one proof hash changed, or the proof of diploma-04: **UNKNOWN / INVALID**; a Clique proof on PoW: wrong network and contract | same, `clique-verifier-4-modified-proof.png`, `clique-verifier-5-other-proof.png` |
| 7 | Stopped node resyncs after restart | Verifier stopped 30 to 45 s while the chain advanced, then restarted: **same head and hash after 10.7 s (Clique) and 10.6 s (PoW)** | `<net>-scenario7-restart.txt`; full test a in `experiments/resilience/` |
| 8 | Network partition, reconnection, reorganizations | from the resilience tests c + d (5-minute split): the longer branch wins, the other side's blocks are reorganized away, `conflictB` is lost | `experiments/resilience/README.md` |

After the issuance, `check.sh` ended with `ALL CHECKS PASSED` on both networks (`<net>-check-after-issuance.txt`). The proofs of both batches are committed in `samples/proofs/<net>/batch-1/`.

**Commands** (`<net>` = `pow` or `clique`; `<id>` = the proposal id printed by the first command):

| # | Command |
|---|---|
| 1 | `node scripts/issue.js samples/late-graduate/diploma-13.pdf --network <net>`, `node scripts/approve.js <id> --as university-3 --pdf samples/late-graduate/diploma-13.pdf --network <net>`, then `node merkle/verify-proof.js samples/late-graduate/diploma-13.pdf --network <net>` |
| 2 | `node merkle/verify-proof.js samples/tampered/modified-diploma-03.pdf samples/proofs/<net>/batch-1/diploma-03.json --network <net>` |
| 3 | `node scripts/revoke.js samples/diplomas/diploma-05.pdf --reason fraud --proof samples/proofs/<net>/batch-1/diploma-05.json --network <net>` + `approve.js <id> --pdf …`, then `verify-proof.js` |
| 4 | `node scripts/check-unauthorized.js samples/late-graduate/diploma-13.pdf --network <net>` |
| 5 | `node scripts/issue-batch.js samples/diplomas --network <net>` + `approve.js <id> --as university-2 --pdfs samples/diplomas`, then `verify-proof.js samples/diplomas/diploma-03.pdf samples/proofs/<net>/batch-1/diploma-03.json --network <net>` |
| 6 | `verify-proof.js samples/diplomas/diploma-03.pdf samples/tampered/diploma-03-modified-proof-<net>.json --network <net>` |
| 7 | `docker stop <net>-verifier`, wait, `docker start <net>-verifier`, compare `eth.getBlock("latest")` on the 3 nodes (or `experiments/resilience/t1-verifier-stop.sh`) |
| 8 | `experiments/resilience/t3-split-reconnect.sh` |

**Demo video:** [`docs/demo/demo.mp4`](demo/demo.mp4), **4 min 7 s**, 1920×1080, Clique, with a **French voice-over** (male voice). It was recorded with group B (batch 2, diploma-24, diploma-18 in the table above), because the first class was already issued. `tools/demo/record.js` plays the two apps in headless Chrome like a person: a visible pointer that glides to each button, real mouse clicks, files picked in an explorer panel (click, Shift+click) and dragged onto the drop zones (real drops), smooth scrolling and highlights, with a caption per scenario. Scenarios 4, 7 and 8 are slides with the real terminal outputs. The voice-over is generated offline with the Windows speech engine (`tools/demo/voice.ps1`, voice *Paul*, text in `tools/demo/narration.json`), and each step waits for its sentence. `tools/demo/make-video.js` edits the recording like an editor: each sentence is trimmed to the speech and placed at its step, dead time is cut (a screen that does not visibly change while nobody speaks lasts at most 0.5 s, a confirmation wait 1.2 s, as the captions say), keyframes every 2 s and 48 kHz stereo sound for every player, and the script checks that picture and sound both last the whole video. Evidence of this run: `docs/screenshots/apps/clique-v2-*.png` and `clique-v2-demo-log.txt`; proofs in `samples/proofs/clique/batch-2/`.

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
| D10 | **Confirmation after several blocks** | Clique has no finality, so recent blocks can be reorganized |
| D11 | **JavaScript stack** | Same language as Hardhat; SHA-256 in the browser keeps PDFs private |
| D12 | **Every record per issuer** (interface v2: `verify(issuer, hash)`) | One issuer can never squat, block or revoke another issuer's hash. Cost: the verifier must name the issuer |
| D13 | **One admin, two-step handover with a 3-day delay; admin and issuer never on one account** (`AccessControlDefaultAdminRules`) | A stolen or mistaken handover can be cancelled; the Ministry can never issue. **Why 3 days and not 2:** 2 days can pass completely during a weekend, before the Ministry can react; with 3 days, a handover started on Friday evening still leaves Monday to cancel it. A longer public holiday is still a gap. Cost: about +560k gas at deployment |
| D14 | **Revocation needs `ISSUER_ROLE` as well as being the original issuer** | Removing the role stops a stolen issuer key from mass revocation, which cannot be undone |
| D15 | **RPC filter: `eth_call` only to the registry** | The public endpoint cannot run arbitrary code or state overrides on the Verifier |
| D16 | **Heavy work off-chain; on-chain only the root and the verification** | Hashing, tree and proofs are done off-chain; on-chain work is public, permanent and paid for (report section 4) |
| D17 | **Ministry and University are 2-of-3 multisigs (our own small contract), and the registry can cut off a compromised issuer** (`markIssuerCompromised`) | One stolen or lost key can no longer issue, revoke or change roles; a replaced owner keeps the same institution address; the fakes of a compromised issuer are marked without listing them one by one. Cost: our own code, not a reviewed library (§14) |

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
- **2 stolen or 2 lost keys.** The 2-of-3 multisig holds against **one** stolen or lost key. With **2 stolen keys** of the University, the thief issues fakes that verify as genuine under the real University address until the Ministry notices and calls `markIssuerCompromised`. Monitoring of `CertificateIssued` events is still needed. With **2 stolen keys** of the Ministry, the thief controls the admin. With **2 lost keys**, the remaining owner cannot replace anybody (a replacement needs 2), so that institution is blocked for good. There is no recovery path.
- **The Ministry can invalidate a university's diplomas.** `markIssuerCompromised` is a real power: 2 Ministry owners can mark any issuer and turn its diplomas from a chosen date on into `Revoked`. It needs 2 people and leaves a public event (`IssuerCompromised`), but the University cannot block it. The date can be corrected, the address can never be an issuer again, and the university must continue under a new address and issue those diplomas again.
- **Diplomas wrongly revoked by a thief stay revoked.** Before the compromise is noticed, a thief with 2 University keys can revoke real diplomas (with one of the four reasons). Revocations cannot be undone, and `markIssuerCompromised` does not undo them: the university must issue the diploma again under its new address.
- **All keys are on one PC in the prototype.** The six owner keys are all on the same machine, so the "2 different people" assumption does not hold: whoever takes that PC has every key. In production, each owner key is held by a different person on a hardware wallet.
- **Our multisig has no external audit.** `MultiSig.sol` is about 180 lines (mostly comments) and fully covered by tests, but it is our own code. A reviewed multisig (for example Safe) would be the choice for production.
- **A stolen admin key** (now: 2 of 3 Ministry keys) can still grant `ISSUER_ROLE` to an account it controls (fakes then show that account, so the verifier's list of known issuers matters). The handover delay (3 days) only protects the admin role itself, and only if the real Ministry notices and cancels in time. A longer public holiday is still a gap.
- **Revocation reasons are public and permanent.** The contract only accepts four codes, so no name can be written (§5.2).
- **No pause, no upgrade.** A bug means deploying a new contract at a new address. `issuedAt` is the block timestamp, which a signer can shift by a few seconds.
- **The verifier trusts the node that answers.** A compromised node can return any status. Asking two independent nodes (§7.2) reduces this; a light client would remove it.
- **Dependencies.** `npm audit` (December 2026): 49 findings, all in development tools except 4 moderate ones in `@openzeppelin/merkle-tree` → `uuid` (a buffer check in uuid v3/v5/v6 when `buf` is passed, which the tree library does not do). Every fix needs `npm audit fix --force`, which would downgrade packages, so none is applied.
- **Operational cost:** nodes, key management, new skills for every institution.

**Comparison of the three variants** (design comparison, not a measurement: only A is built):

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

## 15. Project organization

Work is split by **layer**, so each part has a clear owner:

| Role | Owns |
|---|---|
| **M1: Infrastructure & security** | Geth networks (PoW + Clique), Docker, peers and sync, RPC filter, consensus measurements, resilience tests, STRIDE |
| **M2: Contract & applications** | `CertificateRegistry`, Hardhat tests, deployment, Merkle tree, issuer and verifier apps, gas measurements |
| **Both** | Bibliography, report, demo video, final review; each tests the other's part |

**Working rules**
- Each member works on **their own branches** and opens **pull requests**; the other reviews. Every step ends with a pull request merged into `main`.
- **Parts in sequence:** (1) Day 0 together, where every shared interface is fixed: contract interface (§5.1, committed as `contracts/ICertificateRegistry.sol`), JSON proof format (§7.1), `config/networks.json`, `deployments/<network>.json` format. (2) Two **independent tracks**, each using only what is merged in `main`. (3) **Integration sessions**: A-I1 deploy, A-I2 demo rehearsal, A-I3 final run (see the table below).
- M2 develops and tests on a **local Hardhat node**; M1 generates its own test traffic (`traffic.js`). Neither track needs the other's scripts.

Order: Day 0, then Variant A. Variants B and C are only discussed in the report.

| | Infrastructure (M1) | Smart contract & apps (M2) | Integration (together) |
|---|---|---|---|
| **Day 0** | Repo, tools, accounts, `config/networks.json` | Hardhat project, `ICertificateRegistry.sol`, example JSON proof, deployments format | — |
| **A · Private blockchain** | 1. PoW network · 2. Clique network · 3. First measurements · 4. RPC filter · 5. Measurement scripts + `traffic.js` · 6. Full consensus measurements · 7. Resilience tests | 1. Contract v1 · 2. Finish the contract · 3. Tests · 4. Deploy + CLI scripts · 5. Merkle tooling · 6. Issuer app · 7. Verifier app · 8. Demo data · 9. Gas measurements | A-I1 Deploy (after A1-4, A2-4) · A-I2 Demo rehearsal (after A1-5, A2-8) · A-I3 Final run (after A1-7, A2-9) |
| **Shared** | Bibliography (EBSI, Certificate Transparency, 2 papers) · STRIDE lead · report assembly · video 7–8 | Bibliography (Blockcerts, Wüst & Gervais) · STRIDE review · video 1–6 + editing | — |

A deliverable counts only if it is **in the repo and reproducible from this guide**.
