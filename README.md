<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
    <img src="docs/assets/banner-light.svg" alt="Diploma Integrity and Authenticity: a private blockchain registry for diploma hashes. A Merkle tree of four hashes above a chain of blocks." width="100%">
  </picture>
</p>

# Diploma Integrity & Authenticity

*Diploma Integrity and Authenticity without a Single Point of Trust: A Private Blockchain Approach*

A registry on a private Ethereum-style blockchain where universities publish the SHA-256 hash of each diploma, so that anyone can check a PDF without asking the university.

[![tests](https://github.com/AchrefHemissi/diploma-blockchain/actions/workflows/tests.yml/badge.svg)](https://github.com/AchrefHemissi/diploma-blockchain/actions/workflows/tests.yml)
![Solidity 0.8.24](https://img.shields.io/badge/Solidity-0.8.24-363636)
![Hardhat 2](https://img.shields.io/badge/Hardhat-2.x-f9c80e)
![Geth 1.11.6](https://img.shields.io/badge/Geth-1.11.6-2b3a67)
![Node 22+](https://img.shields.io/badge/Node.js-22%2B-3c873a)
![Status: feasibility study](https://img.shields.io/badge/status-feasibility%20study-lightgrey)

> **A feasibility study on one machine, not a product.** The networks and the contract are built and measured. The issuer and verifier applications and the Merkle tooling are **not built yet**. See [Status](#project-status) and [Limits](#limits).

## The problem and the idea

A recruiter receives a diploma as a PDF and cannot tell whether it is genuine or was edited. Asking the university works, but it depends on one party being online, willing and honest.

We publish only the **hash** of each diploma (one by one, or one **Merkle root** for a whole class). The recruiter hashes the PDF and looks it up: no account, no transaction, no fee. **Integrity** (the file was not changed) comes from the hash. **Authenticity** (the university really issued it) comes from the issuer address stored in the contract. No PDF and no personal data ever go on the chain.

"Without a single point of trust" is the goal of the design: three nodes that each hold a full copy, two block signers (University and Ministry), and 2-of-3 multisigs instead of single keys. It is a goal, not a property proven in production.

## Main flow

```mermaid
flowchart LR
  subgraph U["University"]
    P["diploma.pdf"] --> H["SHA-256 hash"]
    H -->|"one diploma"| I1["issue(hash)"]
    H -->|"a whole class"| M["Merkle tree"] --> I2["issueBatch(root)"]
  end
  I1 --> R[("CertificateRegistry<br/>on the blockchain")]
  I2 --> R
  subgraph V["Recruiter"]
    P2["received.pdf"] --> H2["SHA-256 hash"] --> Q["verify(...)<br/>free read, no account"]
  end
  Q --> R
  R --> A{{"Valid / Revoked / Unknown"}}
  classDef uni fill:#dbeafe,stroke:#257de0,color:#0f172a;
  classDef chain fill:#ffedd5,stroke:#f47230,color:#0f172a;
  classDef res fill:#dcfce7,stroke:#2e9e5b,color:#0f172a;
  class P,H,I1,M,I2,P2,H2,Q uni;
  class R chain;
  class A res;
```

## Key results

All numbers come from this repository. Click the source to see the full table.

| Result | Number | Source |
|---|---|---|
| Idle cost of consensus | A PoW miner uses **99 %** of one CPU core with nobody issuing, a Clique signer **0.3 %** (mean of 10 runs) | [consensus summary](experiments/consensus/results/summary.md) |
| Cost of a class | One batch of 100 diplomas costs **323,967 gas**, 100 single issues through the multisig cost 25,414,731: **78 times less** | [gas summary](experiments/gas/results/summary.md) |
| Reads while a signer is stopped | **28 of 28** reads worked through the filter while the Ministry signer was stopped for 2 minutes (PoW and Clique). Clique stopped producing blocks, as expected with 2 signers | [test e](experiments/resilience/README.md#e-stop-the-ministry-for-2-minutes) |
| Contract tests | **62** tests pass (31 registry, 17 governance, 12 multisig, 2 interface), run on every push | [`test/`](test/), [workflow](.github/workflows/tests.yml) |

<table>
  <tr>
    <td width="50%"><img src="experiments/consensus/charts/cpu-idle.svg" alt="Bar chart of CPU use per node with no transactions: PoW University and Ministry nodes about 99 percent of one core, Clique nodes about 0.3 percent."></td>
    <td width="50%"><img src="experiments/gas/charts/gas-total.svg" alt="Line chart, log scale, of the total gas to issue 1 to 100 diplomas, one by one or as a batch, directly or through the multisig."></td>
  </tr>
</table>

## How it works

### Architecture

Three Docker nodes with different roles, on one machine. Verifiers reach only the read-only node, through a filter that allows four methods.

```mermaid
flowchart LR
  subgraph NET["Private network: Geth 1.11.6, PoW or Clique"]
    UN["University node<br/>signer or miner"] <-->|"P2P"| MN["Ministry node<br/>signer or miner"]
    UN <-->|"P2P"| VN["Verifier node<br/>no key, no signing"]
    MN <-->|"P2P"| VN
  end
  F["RPC filter<br/>eth_call, eth_chainId,<br/>eth_blockNumber, net_version"] --> VN
  W["Recruiter<br/>browser, read only"] --> F
  classDef node fill:#dbeafe,stroke:#257de0,color:#0f172a;
  classDef ro fill:#dcfce7,stroke:#2e9e5b,color:#0f172a;
  classDef flt fill:#fef9c3,stroke:#ca8a04,color:#0f172a,stroke-dasharray: 4 3;
  class UN,MN node;
  class VN ro;
  class F flt;
```

The block-signing keys sit on the nodes and hold no contract role. Details: [guide §4](docs/GUIDE.md#4-variant-a-private-blockchain).

### Merkle proof

A class is one root on the chain. Each graduate keeps a proof of about log₂(N) hashes. The contract rebuilds the root from the hash and the proof and compares it with the stored one.

```mermaid
flowchart BT
  A["hash A<br/>the diploma"] --> AB["hash AB"]
  B["hash B<br/>proof"] --> AB
  C["hash C"] --> CD["hash CD<br/>proof"]
  D["hash D"] --> CD
  AB --> ROOT["root<br/>stored on-chain"]
  CD --> ROOT
  classDef d fill:#ffedd5,stroke:#f47230,color:#0f172a;
  classDef p fill:#dcfce7,stroke:#2e9e5b,color:#0f172a;
  classDef n fill:#dbeafe,stroke:#257de0,color:#0f172a;
  class A d;
  class B,CD p;
  class AB,ROOT n;
```

Convention: OpenZeppelin `StandardMerkleTree`, so the off-chain tree and the contract match. See [guide §6](docs/GUIDE.md#6-merkle-tree-convention).

### 2-of-3 multisig

The University and the Ministry each act through a small multisig contract, [`MultiSig.sol`](contracts/MultiSig.sol). The registry only sees the multisig address, so a key can be replaced without changing the identity of the institution.

```mermaid
flowchart LR
  K1["key 1"] -->|"1. propose"| MS["MultiSig<br/>2 of 3 must agree"]
  K2["key 2"] -->|"2. approve"| MS
  K3["key 3"] -.->|"not needed"| MS
  MS -->|"3. call"| REG["CertificateRegistry"]
  classDef k fill:#dbeafe,stroke:#257de0,color:#0f172a;
  classDef m fill:#dcfce7,stroke:#2e9e5b,color:#0f172a;
  classDef r fill:#ffedd5,stroke:#f47230,color:#0f172a;
  class K1,K2,K3 k;
  class MS m;
  class REG r;
```

### When keys are stolen

```mermaid
flowchart TD
  S1["1 key stolen or lost"] --> O1["The thief cannot act alone.<br/>The two other owners replace the key."]
  S2["2 University keys stolen"] --> F["Fake diplomas are issued"]
  F --> MK["The Ministry (2 keys) calls<br/>markIssuerCompromised(issuer, since)"]
  MK --> RV["From the date since, that issuer's diplomas<br/>read as Revoked: issuer-compromised.<br/>Older ones stay Valid."]
  classDef ok fill:#dcfce7,stroke:#2e9e5b,color:#0f172a;
  classDef bad fill:#fee2e2,stroke:#dc2626,color:#0f172a;
  classDef act fill:#dbeafe,stroke:#257de0,color:#0f172a;
  class S1,O1 ok;
  class S2,F bad;
  class MK,RV act;
```

Fakes look genuine until the Ministry acts, and two stolen or two lost keys of one institution are a real limit. See [guide §5.5](docs/GUIDE.md#55-the-multisig) and [§14](docs/GUIDE.md#14-known-limits).

## Security problems we found and fixed

Our own review and tests found three problems. Each has a test or a recorded run.

| Problem | Fix | Evidence |
|---|---|---|
| **RPC filter bypass.** Geth reads JSON keys without caring about case, so `{"method":"eth_call","Method":"web3_clientVersion"}` passed the filter but ran a blocked method | The filter now rebuilds every request with only the four standard fields | [before](docs/screenshots/rpc-filter/bypass-before.txt), [after](docs/screenshots/rpc-filter/bypass-after.txt), [26 filter tests](network/rpc-filter/filter.test.js) |
| **Copied hash.** With one global list, a university could register another one's hash first and block it | Records are kept per (issuer, hash) and `verify` takes the issuer. Two universities can hold the same hash, and revoking one does not touch the other | [`test/CertificateRegistry.test.js`](test/CertificateRegistry.test.js) |
| **Single admin key.** One stolen or lost key meant full control, or none | The admin and the issuer are 2-of-3 multisigs, handover takes two steps with a 3-day delay, and `markIssuerCompromised` limits the damage of a stolen issuer | [`test/Governance.test.js`](test/Governance.test.js), [`test/MultiSig.test.js`](test/MultiSig.test.js) |

The full STRIDE table is in the [guide §11](docs/GUIDE.md#11-security-analysis-stride) and the [report](report/).

## Quick start

**Prerequisites:** Node.js 22 or newer (developed on 24.11.1; the Hardhat engine needs 22) with npm 10; Docker Engine 24+ for the networks (the image `ethereum/client-go:v1.11.6` is pulled automatically); `openssl` only to create accounts. Geth 1.11.6 is the last version with both Proof of Work and Clique.

**Tests and contracts, no key and no Docker needed:**

```bash
git clone https://github.com/AchrefHemissi/diploma-blockchain.git
cd diploma-blockchain
npm ci
npm run compile
npm test                              # 62 contract tests, in-process Hardhat network
npm run test:filter                   # 26 tests of the RPC filter
npx hardhat run scripts/deploy.js     # full deployment on the in-process network, prints the addresses
```

**Proof-of-Work network (Docker, no key needed).** The nodes use committed node identities and mining needs no key on the node:

```bash
cd network/pow
./scripts/init.sh             # writes block 0 into the 3 data folders
./scripts/start.sh            # first start: about 40 s to build the mining data set
./scripts/connect-peers.sh
./scripts/snapshot.sh         # same block number and hash on the 3 nodes
./scripts/stop.sh             # stops the nodes, keeps the chain
```

**Clique network and deployment on a network: your own keys.** The folder `keys/` is **not** in the repository (it is git-ignored, with `.env` and the password files), and nobody should ever commit it. Create your own accounts, then rebuild the genesis file from their addresses:

```bash
npm run accounts:create               # needs Docker and openssl: creates keys/ and fills config/accounts.json
npm run accounts:missing              # creates the 4 other multisig owners, never touches an existing key
node network/clique/scripts/make-genesis.js
cd network/clique && ./scripts/init.sh --force && ./scripts/start.sh
```

Your accounts have different addresses from ours, so `config/accounts.json`, the genesis files (the PoW one funds our addresses in its `alloc`) and the files in `deployments/` describe **our** chains. To deploy on your own chain, set aside our `deployments/<network>.json` (the script never overwrites it), then run `npx hardhat run scripts/deploy.js --network clique`. Every step, with the options and the checks, is in the [guide](docs/GUIDE.md).

## Project status

| | |
|---|---|
| **Done** | PoW and Clique networks (3 Geth nodes each, Docker) · read-only RPC filter · `CertificateRegistry` and `MultiSig` · 62 tests · both multisigs and the registry deployed on both networks (no diploma issued yet) · consensus, resilience and gas measurements · STRIDE analysis · report |
| **In progress** | Conclusion of the report |
| **Planned** | Merkle tree tool (`merkle/`, empty) · issuer and verifier applications (`apps/`, empty) · issuing real diplomas on the networks and the demo scenarios · a public-network deployment and an anchor on a public network (designed in the report, not built) |

## Limits

- One machine: all nodes and both signers run on one computer, and all owner keys are on one PC. The independence of the signers is not demonstrated.
- Two signers protect against one compromised party, not against both of them together. Clique has no finality, so a client waits for confirmations.
- The Ministry is still the only institution that authorizes universities, and it can mark an issuer as compromised.
- Two stolen or two lost keys of one institution break its multisig. `MultiSig.sol` is our own code and has no external audit.
- Geth 1.11.6 no longer receives security updates. It is needed because newer versions removed PoW and Clique.
- The hash proves the file, not the person who presents it. The tests run on the in-process Hardhat network.

The full list is in the [guide §14](docs/GUIDE.md#14-known-limits), and the report compares a private blockchain, a public network and a central database with a recommendation by situation.

## Repository map

```text
contracts/    CertificateRegistry, MultiSig, interface
test/         62 Hardhat tests
scripts/      deploy, check-deployment, account creation
network/      pow/, clique/ (Docker nodes) and rpc-filter/
deployments/  addresses of the contracts on our two networks
experiments/  consensus, resilience and gas: scripts, results, charts
docs/         GUIDE.md (full guide), screenshots/ (recorded evidence), assets/
report/       LaTeX report (build: cd report && latexmk -pdf main.tex)
config/       networks and account addresses (no key)
```

**More:** [full technical guide](docs/GUIDE.md) · [report sources](report/) · [consensus results](experiments/consensus/results/summary.md) · [resilience results](experiments/resilience/README.md) · [gas results](experiments/gas/results/summary.md) · [bibliography note](docs/bibliography/note.pdf)

## Authors

- **Mohamed Achref Hemissi** ([@AchrefHemissi](https://github.com/AchrefHemissi)): networks, security, experiments
- **Khalil Ghimaji**: smart contract, tests

Project of the Blockchain module, Computer Science Engineering (GL5), INSAT, academic year 2026–2027.
