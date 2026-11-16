# VDR CL no-principal-reserve — compile honesty (A.2)

Stamp: UI88-97 publish prep. Seat Eng Auto `fcc0d4c2`.

## Live on-chain baseline (RPC — not this tip)

| Item | Value |
|---|---|
| Proxy | `0xc71e246DD78B37C2fABc905D340932F28F503433` |
| Live impl | `0x8Cc833854AA38009716F69c23706e3fb63F21A95` |
| Live OLD RewardLib (FORBIDDEN for NEW link) | `0x22fBeEb15976fb18ce0c1c8aA971bbF6C17560d5` |
| Dual-RPC materials | UI88-93 @ block **2179175** |

Live bytecode was compiled with **solc 0.8.33 / optimizer.runs = 0 / viaIR** (CBOR metadata + historical deploy record).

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
| Network `conet` | chainId `224422` | Dry-run / upgrade scripts |

## A.2 status: OPEN (honest)

This machine's Hardhat compiler cache currently contains **only** `solc-macosx-amd64-v0.8.35+commit.47b9dedd`. **No** `0.8.33` binary is present, so Eng **does not** claim a local bytecode match to live impl `0x8Cc833…`.

| Claim | Status |
|---|---|
| Source reviewed (VDR + NEW RewardLib, no principalReserve gate) | YES — from local `5bcaead0…` |
| Config aimed at live 0.8.33 / runs0 | YES — this file + hardhat |
| Reproduced bytecode == live | **NO** — A.2 remains OPEN until a real 0.8.33 compile artifact is produced and compared |

Do not treat tip `6f1a887…` or this graft commit as “live VDR source on chain.” Chain baseline remains RPC until broadcast + verify.
