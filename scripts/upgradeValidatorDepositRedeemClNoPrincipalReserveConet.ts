/**
 * UI88-95 executable upgrade pack — VDR CL settle without 32×staked principalReserve.
 *
 * Tx order (mandatory):
 *   Tx1  Deploy NEW ValidatorDepositRedeemRewardLib
 *   Tx2  Deploy NEW ValidatorDepositRedeem implementation linked to NEW RewardLib
 *        + the 7 live non-RewardLib libraries (NEVER old 0x22fBeEb…)
 *   Tx3  proxy.upgradeToAndCall(NEW_IMPL, 0x)
 *
 * Default = dry-run (no eth_sendTransaction). Broadcast requires BOTH:
 *   ENABLE_MAINNET_BROADCAST=1
 *   CONFIRM_VDR_UPGRADE=YES
 *
 * Usage (dry-run / precheck only — default):
 *   npm run compile
 *   npx hardhat run scripts/upgradeValidatorDepositRedeemClNoPrincipalReserveConet.ts --network conet
 *
 * Usage (broadcast — HOLD until Codex/user authorize; not this Eng seat alone):
 *   ENABLE_MAINNET_BROADCAST=1 CONFIRM_VDR_UPGRADE=YES \
 *     npx hardhat run scripts/upgradeValidatorDepositRedeemClNoPrincipalReserveConet.ts --network conet
 *
 * Env:
 *   VDR_PROXY — default 0xc71e246DD78B37C2fABc905D340932F28F503433
 *   VDR_EXPECTED_IMPL — default live 0x8Cc833… (precheck abort if EIP-1967 ≠)
 *   VDR_FORBIDDEN_REWARD_LIB — default 0x22fBeEb… (abort if linked)
 *   GAS_LIMIT_TX1 / GAS_LIMIT_TX2 / GAS_LIMIT_TX3 — optional caps
 *   MAX_FEE_GWEI / MAX_PRIORITY_FEE_GWEI — optional fee caps (wei computed)
 */
import fs from 'fs'
import path from 'path'
import { network as networkModule } from 'hardhat'

const CHAIN_ID = 224422n
const PROXY =
	process.env.VDR_PROXY?.trim() || '0xc71e246DD78B37C2fABc905D340932F28F503433'
const EXPECTED_LIVE_IMPL =
	process.env.VDR_EXPECTED_IMPL?.trim() ||
	'0x8Cc833854AA38009716F69c23706e3fb63F21A95'
const FORBIDDEN_REWARD_LIB =
	process.env.VDR_FORBIDDEN_REWARD_LIB?.trim() ||
	'0x22fBeEb15976fb18ce0c1c8aA971bbF6C17560d5'
const EIP1967_IMPL_SLOT =
	'0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'
const EIP170_MAX = 24576

/** Live CoNET libraries (UI88-93 dual-RPC / Blockscout) — RewardLib replaced in Tx1. */
const LIVE_LIBS_KEEP = {
	ValidatorDepositRedeemAllocLib: '0xB94bcB09BB536aFF22553ef565BA1a4a72Fb2ADB',
	ValidatorDepositRedeemBundleLib: '0x8E7e69b20E7ab8f9A674CCC6b6EEA669C2FEdC68',
	ValidatorDepositRedeemDepositLib: '0x58c3220792216C9713389091118c7962B5192198',
	ValidatorDepositRedeemExitLib: '0x2E07F8b0a99136F2D8497eBDC774ED66E719CAC0',
	ValidatorDepositRedeemReleaseLib: '0x1cB79435B5c8D118AA3d22C04833aef9E7a400d1',
	ValidatorDepositRedeemStatsLib: '0x4f86C913efe79686D029374B2E782bf0a4fa3676',
	ValidatorDepositRedeemTransferLib: '0xc3E1A0F07124cc2f3dBb892165835051B2d85FbE',
} as const

const LIVE_IMPL_SHA256 =
	'754c1ec742e55c1b2c0720b11e75d2f8b0a38a56d855e0ab7a59a5ae5b62ffba'
const LIVE_REWARD_LIB_SHA256 =
	'3c648b9bc2ef2849419ef556708a0ac821a7979187564f72bc5c1eacae5d7108'

function broadcastEnabled(): boolean {
	return (
		process.env.ENABLE_MAINNET_BROADCAST === '1' &&
		process.env.CONFIRM_VDR_UPGRADE === 'YES'
	)
}

function optUint(name: string): bigint | undefined {
	const v = process.env[name]?.trim()
	if (!v) return undefined
	return BigInt(v)
}

async function codeSha256Hex(
	ethers: Awaited<ReturnType<typeof networkModule.connect>>['ethers'],
	addr: string,
): Promise<{ size: number; sha256: string }> {
	const crypto = await import('crypto')
	const code = await ethers.provider.getCode(addr)
	const hex = code.startsWith('0x') ? code.slice(2) : code
	const buf = Buffer.from(hex, 'hex')
	return {
		size: buf.length,
		sha256: crypto.createHash('sha256').update(buf).digest('hex'),
	}
}

async function main() {
	const { ethers } = await networkModule.connect()
	const [deployer] = await ethers.getSigners()
	const net = await ethers.provider.getNetwork()
	const doBroadcast = broadcastEnabled()

	console.log('=== ENG-UI88-95 VDR CL no-principalReserve upgrade pack ===')
	console.log('mode', doBroadcast ? 'BROADCAST' : 'DRY_RUN (default)')
	console.log('deployer', deployer.address)
	console.log('proxy', PROXY)
	console.log('chainId', net.chainId.toString())

	if (net.chainId !== CHAIN_ID) {
		throw new Error(`Abort: chainId ${net.chainId} ≠ ${CHAIN_ID}`)
	}

	const nonce = await ethers.provider.getTransactionCount(deployer.address, 'pending')
	const bal = await ethers.provider.getBalance(deployer.address)
	console.log('nonce', nonce)
	console.log('balanceWei', bal.toString())

	const beforeSlot = await ethers.provider.getStorage(PROXY, EIP1967_IMPL_SLOT)
	const beforeImpl = ethers.getAddress('0x' + beforeSlot.slice(-40))
	console.log('currentImpl', beforeImpl)
	if (beforeImpl.toLowerCase() !== EXPECTED_LIVE_IMPL.toLowerCase()) {
		throw new Error(
			`Abort: EIP-1967 impl ${beforeImpl} ≠ expected live ${EXPECTED_LIVE_IMPL} (intervening upgrade?)`,
		)
	}

	const liveImplDig = await codeSha256Hex(ethers, beforeImpl)
	const liveRewardDig = await codeSha256Hex(ethers, FORBIDDEN_REWARD_LIB)
	console.log('liveImpl', liveImplDig)
	console.log('liveOldRewardLib', liveRewardDig)
	if (liveImplDig.sha256 !== LIVE_IMPL_SHA256) {
		throw new Error(
			`Abort: live impl SHA-256 ${liveImplDig.sha256} ≠ baseline ${LIVE_IMPL_SHA256}`,
		)
	}
	if (liveRewardDig.sha256 !== LIVE_REWARD_LIB_SHA256) {
		throw new Error(
			`Abort: live RewardLib SHA-256 ${liveRewardDig.sha256} ≠ baseline ${LIVE_REWARD_LIB_SHA256}`,
		)
	}

	for (const [name, addr] of Object.entries(LIVE_LIBS_KEEP)) {
		const c = await ethers.provider.getCode(addr)
		if (!c || c === '0x') throw new Error(`Abort: live lib ${name} ${addr} has no code`)
	}

	const adminAbi = [
		'function owner() view returns (address)',
		'function upgradeToAndCall(address,bytes)',
	] as const
	const proxyAsOwnable = await ethers.getContractAt(
		['function owner() view returns (address)'],
		PROXY,
	)
	let owner: string | null = null
	try {
		owner = await proxyAsOwnable.owner!()
		console.log('proxy.owner', owner)
	} catch {
		console.log('proxy.owner', '(unreadable — UUPS _authorizeUpgrade may use different admin)')
	}
	if (owner && owner.toLowerCase() !== deployer.address.toLowerCase()) {
		console.warn(
			`WARN: deployer ${deployer.address} ≠ owner ${owner} — upgrade may revert unless deployer is authorized`,
		)
		if (doBroadcast) {
			throw new Error('Abort broadcast: deployer is not proxy owner')
		}
	}

	// --- Tx1: NEW RewardLib (compile artifact only in dry-run) ---
	const RewardLibFactory = await ethers.getContractFactory('ValidatorDepositRedeemRewardLib')
	const rewardLibBytecode = RewardLibFactory.bytecode
	if (!rewardLibBytecode || rewardLibBytecode === '0x') {
		throw new Error('Abort: empty RewardLib bytecode — run npm run compile first')
	}
	const rewardLibRuntimeEstimate = Math.floor((rewardLibBytecode.length - 2) / 2)
	console.log('Tx1 RewardLib creationBytecodeApprox', rewardLibRuntimeEstimate)
	if (rewardLibRuntimeEstimate >= EIP170_MAX) {
		throw new Error(`Abort: RewardLib creation blob suspiciously ≥ EIP-170 (${EIP170_MAX})`)
	}

	let newRewardLib = ''
	if (doBroadcast) {
		const gas1 = optUint('GAS_LIMIT_TX1')
		const tx1 = await RewardLibFactory.deploy(gas1 ? { gasLimit: gas1 } : {})
		await tx1.waitForDeployment()
		newRewardLib = await tx1.getAddress()
		console.log('Tx1 NEW RewardLib', newRewardLib)
	} else {
		newRewardLib = '0xNEW_REWARD_LIB_DRY_RUN'
		console.log('Tx1 DRY_RUN — would deploy NEW RewardLib (not sent)')
	}

	if (newRewardLib.toLowerCase() === FORBIDDEN_REWARD_LIB.toLowerCase()) {
		throw new Error('Abort: NEW RewardLib address equals FORBIDDEN old RewardLib')
	}

	const libraries: Record<string, string> = {
		...LIVE_LIBS_KEEP,
		ValidatorDepositRedeemRewardLib: doBroadcast ? newRewardLib : FORBIDDEN_REWARD_LIB,
	}
	// Dry-run still must refuse linking the forbidden address into a would-be broadcast map.
	if (doBroadcast && libraries.ValidatorDepositRedeemRewardLib.toLowerCase() === FORBIDDEN_REWARD_LIB.toLowerCase()) {
		throw new Error('Abort: libraries still point at old RewardLib 0x22fBeEb…')
	}
	if (!doBroadcast) {
		// Replace with placeholder label for receipt clarity; factory link uses compile placeholders.
		libraries.ValidatorDepositRedeemRewardLib = '0xNEW_REWARD_LIB_DRY_RUN'
		console.log(
			'Tx2 DRY_RUN link map: NEW RewardLib placeholder + 7 live libs (old 0x22fBeEb FORBIDDEN)',
		)
	}

	const statsLibAddr = LIVE_LIBS_KEEP.ValidatorDepositRedeemStatsLib
	const ImplFactory = await ethers.getContractFactory('ValidatorDepositRedeem', {
		libraries: doBroadcast
			? {
					...LIVE_LIBS_KEEP,
					ValidatorDepositRedeemRewardLib: newRewardLib,
				}
			: {
					// Hardhat still needs real addresses to resolve link placeholders for deploy()
					// In dry-run we use old RewardLib ONLY to materialize bytecode for size/precheck,
					// then explicitly reject that link for broadcast semantics.
					...LIVE_LIBS_KEEP,
					ValidatorDepositRedeemRewardLib: FORBIDDEN_REWARD_LIB,
				},
	})

	const implCreation = ImplFactory.bytecode
	const implCreationSize = Math.floor((implCreation.length - 2) / 2)
	console.log('Tx2 impl creationBytecodeApprox', implCreationSize)
	if (implCreationSize >= EIP170_MAX * 2) {
		console.warn('WARN: large creation bytecode (includes ctor); runtime checked after deploy')
	}

	let newImpl = ''
	if (doBroadcast) {
		const gas2 = optUint('GAS_LIMIT_TX2')
		const impl = await ImplFactory.deploy(statsLibAddr, gas2 ? { gasLimit: gas2 } : {})
		await impl.waitForDeployment()
		newImpl = await impl.getAddress()
		const dig = await codeSha256Hex(ethers, newImpl)
		console.log('Tx2 NEW impl', newImpl, dig)
		if (dig.size > EIP170_MAX) {
			throw new Error(`Abort: NEW impl runtime ${dig.size} > EIP-170 ${EIP170_MAX}`)
		}
		if (dig.size === 0) throw new Error('Abort: NEW impl has empty code')
	} else {
		newImpl = '0xNEW_IMPL_DRY_RUN'
		console.log(
			'Tx2 DRY_RUN — would deploy NEW impl linked ONLY to NEW RewardLib + 7 live libs (not sent)',
		)
		console.log(
			'NOTE: dry-run Hardhat link used old RewardLib placeholders solely to instantiate Factory; BROADCAST path links NEW only',
		)
	}

	// --- Tx3 ---
	if (doBroadcast) {
		const gas3 = optUint('GAS_LIMIT_TX3')
		const proxy = await ethers.getContractAt(
			[...adminAbi],
			PROXY,
			deployer,
		)
		const upgradeTx = await proxy.upgradeToAndCall!(
			newImpl,
			'0x',
			gas3 ? { gasLimit: gas3 } : {},
		)
		console.log('Tx3 upgradeToAndCall', upgradeTx.hash)
		const rc = await upgradeTx.wait()
		if (rc?.status !== 1) throw new Error('upgradeToAndCall failed')
		const afterSlot = await ethers.provider.getStorage(PROXY, EIP1967_IMPL_SLOT)
		const afterImpl = ethers.getAddress('0x' + afterSlot.slice(-40))
		if (afterImpl.toLowerCase() !== newImpl.toLowerCase()) {
			throw new Error(`Abort: post-upgrade impl ${afterImpl} ≠ ${newImpl}`)
		}
		console.log('verifiedImpl', afterImpl)
	} else {
		console.log(
			'Tx3 DRY_RUN — would upgradeToAndCall(NEW_IMPL, 0x); rollback target remains',
			EXPECTED_LIVE_IMPL,
		)
	}

	const outPath = path.join(
		process.cwd(),
		'deployments/conet-ValidatorDepositRedeem-cl-no-principal-reserve-upgrade.json',
	)
	const receipt = {
		network: 'conet',
		chainId: Number(net.chainId),
		mode: doBroadcast ? 'broadcast' : 'dry-run',
		proxy: PROXY,
		previousImplementation: beforeImpl,
		previousImplementationSha256: liveImplDig.sha256,
		forbiddenOldRewardLib: FORBIDDEN_REWARD_LIB,
		forbiddenOldRewardLibSha256: liveRewardDig.sha256,
		newRewardLib: doBroadcast ? newRewardLib : null,
		newImplementation: doBroadcast ? newImpl : null,
		librariesPlanned: {
			...LIVE_LIBS_KEEP,
			ValidatorDepositRedeemRewardLib: doBroadcast ? newRewardLib : 'NEW_FROM_TX1',
		},
		txOrder: ['Tx1 NEW RewardLib', 'Tx2 NEW impl (NEW RewardLib + 7 live)', 'Tx3 upgradeToAndCall'],
		broadcastGate: {
			ENABLE_MAINNET_BROADCAST: process.env.ENABLE_MAINNET_BROADCAST === '1',
			CONFIRM_VDR_UPGRADE: process.env.CONFIRM_VDR_UPGRADE === 'YES',
			armed: doBroadcast,
		},
		rollbackImpl: EXPECTED_LIVE_IMPL,
		timestamp: new Date().toISOString(),
		notes: [
			'Default dry-run: no eth_sendTransaction',
			'NEVER link old RewardLib 0x22fBeEb… on broadcast path',
			'Candidate compile is workspace solc (see hardhat.config); live reconstruct = 0.8.33/runs0 OPEN',
		],
	}
	fs.writeFileSync(outPath, JSON.stringify(receipt, null, 2))
	console.log('wrote', outPath)
	if (!doBroadcast) {
		console.log('HOLD: set ENABLE_MAINNET_BROADCAST=1 CONFIRM_VDR_UPGRADE=YES only after Codex/user authorize')
	}
}

main().catch((e) => {
	console.error(e)
	process.exit(1)
})
