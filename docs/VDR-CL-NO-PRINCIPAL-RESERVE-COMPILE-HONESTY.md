# VDR CL no-principal-reserve — compile honesty (A.2)

Stamp: UI88-97B fix publish tree. Seat Eng Auto `fcc0d4c2`.

## Live on-chain baseline (RPC — not this tip)

| Item | Value |
|---|---|
| Proxy | `0xc71e246DD78B37C2fABc905D340932F28F503433` |
| Live impl | `0x8Cc833854AA38009716F69c23706e3fb63F21A95` |
| Live OLD RewardLib (FORBIDDEN for NEW link) | `0x22fBeEb15976fb18ce0c1c8aA971bbF6C17560d5` |
| Dual-RPC materials | UI88-93 @ block **2179175** |

Live bytecode was compiled with **solc 0.8.33 / optimizer.runs = 0 / viaIR / bytecodeHash none / debug.revertStrings=strip**.

## This repo tip before graft

`main` @ `6f1a88757d0aa1a0490d9867b15fbcb214a16131` (Initial commit AA stack) had:

- `solidity.version = 0.8.33`
- `optimizer.runs = 50` (AA-era default — **not** live VDR runs)

## Publish-config delta (explicit)

`hardhat.config.ts` for this VDR round is set to:

| Setting | Value | Note |
|---|---|---|
| solc | **0.8.33** | Matches live major |
| optimizer.runs | **0** | Matches live VDR (delta from tip's historical `runs: 50`) |
| viaIR | true | Matches live / stack-too-deep need |
| bytecodeHash | **none** | Matches live |
| **debug.revertStrings** | **strip** | **UI88-97B** — required for EIP-170 (absent on `6f704bc` → 28327B) |
| Network `conet` | chainId `224422` | Dry-run / upgrade scripts |

Frozen `6f704bc` without strip: Codex size report SHA `a3726363…` → VDR **28327B**. Isolated strip-control SHA `5307ffe7…` → **24562B / 1526B** (control only). Candidate tree must recompile after formal config fix — do not paste control as candidate proof.

## A.2 status: CLOSE-READY (Codex evidence; Grok to MATCH)

Codex exact reproduce of old live CREATE/RUNTIME under solc 0.8.33: report SHA `330c439461fe3286a2aaf7bc7294b18084fda2b4682dd1be38ac6a6fa8184dba`. Eng does **not** Self-FINAL; Grok signs close / publish MATCH.

| Claim | Status |
|---|---|
| Source reviewed (VDR + NEW RewardLib, no principalReserve gate) | YES |
| Config aimed at live 0.8.33 / runs0 / **strip** | YES — this file + hardhat |
| Old-impl CREATE/RUNTIME byte-match (Codex) | CLOSE-READY — `330c4394…` |
| Candidate tree sizes after strip (same-tree compile) | See ENG-UI88-97B receipt |

Do not treat tip `6f1a887…` or an unpushed graft as “live VDR source on chain.” Chain baseline remains RPC until broadcast + verify.
