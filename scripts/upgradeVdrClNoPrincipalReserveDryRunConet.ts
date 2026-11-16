/**
 * UI88-95 — VDR CL no-principal-reserve upgrade program (Tx1 → Tx2 → Tx3).
 *
 * Default: DRY-RUN / no broadcast. Does NOT call eth_sendTransaction unless
 * ENABLE_BROADCAST=1 is set explicitly.
 *
 * Order:
 *   Tx1  deploy NEW ValidatorDepositRedeemRewardLib
 *   Tx2  deploy NEW ValidatorDepositRedeem impl linked ONLY to NEW RewardLib + 7 live libs
 *   Tx3  proxy.upgradeToAndCall(NEW_IMPL, 0x)
 *
 * Usage:
 *   npm run compile
 *   npx hardhat run scripts/upgradeVdrClNoPrincipalReserveDryRunConet.ts --network conet
 *
 * Env:
 *   VDR_PROXY              default 0xc71e246DD78B37C2fABc905D340932F28F503433
 *   DRY_RUN=1              default behavior (estimate / precheck / stop before send)
 *   ENABLE_BROADCAST=1     required to actually send (still needs gas signer)
 *   GAS_CAP_WEI            optional max gasPrice / maxFeePerGas (wei)
 *   SKIP_ADMIN_PRECHECK=1  skip admins(signer) view (not recommended)
 *
 * FORBIDDEN:
 *   - libraries.ValidatorDepositRedeemRewardLib = 0x22fBeEb15976fb18ce0c1c8aA971bbF6C17560d5
 *   - android-init-NDEF publish path
 *   - broadcast without ENABLE_BROADCAST=1
 */
import fs from 'fs'
import path from 'path'
import { network as networkModule } from 'hardhat'

const PROXY =
	process.env.VDR_PROXY?.trim() || '0xc71e246DD78B37C2fABc905D340932F28F503433'
const OLD_REWARD_LIB = '0x22fBeEb15976fb18ce0c1c8aA971bbF6C17560d5'
const EIP1967_IMPL_SLOT =
	'0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'
const EIP170_MAX = 24576
const EXPECTED_CHAIN_ID = 224422n

/** Live libs from UI88-93 dual-RPC re-read (block 2179175) — DO NOT redeploy these seven. */
const LIVE_LIBS = {
	ValidatorDepositRedeemAllocLib: '0xB94bcB09BB536aFF22553ef565BA1a4a72Fb2ADB',
	ValidatorDepositRedeemBundleLib: '0x8E7e69b20E7ab8f9A674CCC6b6EEA669C2FEdC68',
	ValidatorDepositRedeemDepositLib: '0x58c3220792216C9713389091118c7962B5192198',
	ValidatorDepositRedeemExitLib: '0x2E07F8b0a99136F2D8497eBDC774ED66E719CAC0',
	ValidatorDepositRedeemReleaseLib: '0x1cB79435B5c8D118AA3d22C04833aef9E7a400d1',
	ValidatorDepositRedeemStatsLib: '0x4f86C913efe79686D029374B2E782bf0a4fa3676',
	ValidatorDepositRedeemTransferLib: '0xc3E1A0F07124cc2f3dBb892165835051B2d85FbE',
} as const

const LIVE_IMPL = '0x8Cc833854AA38009716F69c23706e3fb63F21A95'

function broadcastEnabled(): boolean {
	return process.env.ENABLE_BROADCAST === '1'
}

function dryRunDefault(): boolean {
	// Explicit ENABLE_BROADCAST=1 is the only send gate; DRY_RUN unset still means dry.
	if (broadcastEnabled()) return false
	return true
}

async function codeSize(provider: any, addr: string): Promise<number> {
	const code: string = await provider.getCode(addr)
	if (!code || code === '0x') return 0
	return (code.length - 2) / 2
}

async function main() {
	const { ethers } = await networkModule.connect()
	const [deployer] = await ethers.getSigners()
	const net = await ethers.provider.getNetwork()
	const dry = dryRunDefault()
	const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')

	console.log('=== UI88-95 VDR CL no-principal-reserve upgrade pack ===')
	console.log('deployer', deployer.address)
	console.log('proxy', PROXY)
	console.log('chainId', net.chainId.toString())
	console.log('mode', dry ? 'DRY-RUN (no eth_sendTransaction)' : 'BROADCAST ENABLED')
	// Publish profile aims at live 0.8.33/runs0; A.2 OPEN until real 0.8.33 binary matches live.
	console.log('candidate_compiler', '0.8.33 / optimizer.runs=0 / viaIR / cancun / bytecodeHash=none (A.2 OPEN if solc 0.8.33 missing)')

	if (net.chainId !== EXPECTED_CHAIN_ID) {
		throw new Error(`Refuse: chainId ${net.chainId} !== ${EXPECTED_CHAIN_ID}`)
	}

	const beforeSlot = await ethers.provider.getStorage(PROXY, EIP1967_IMPL_SLOT)
	const beforeImpl = ethers.getAddress('0x' + beforeSlot.slice(-40))
	console.log('currentImpl', beforeImpl)
	if (beforeImpl.toLowerCase() !== LIVE_IMPL.toLowerCase()) {
		console.warn(
			`WARN: proxy impl ${beforeImpl} ≠ live baseline ${LIVE_IMPL} — re-read before broadcast`,
		)
	}

	const nonce = await ethers.provider.getTransactionCount(deployer.address)
	const bal = await ethers.provider.getBalance(deployer.address)
	console.log('nonce', nonce)
	console.log('balanceWei', bal.toString())

	// Admin precheck (proxy onlyAdmin / _authorizeUpgrade)
	if (process.env.SKIP_ADMIN_PRECHECK !== '1') {
		const adminView = await ethers.getContractAt(
			['function admins(address) view returns (bool)'],
			PROXY,
			deployer,
		)
		const isAdmin = await adminView.admins(deployer.address)
		console.log('admins(deployer)', isAdmin)
		if (!isAdmin && !dry) {
			throw new Error('deployer is not proxy admin — refuse broadcast Tx3')
		}
		if (!isAdmin) {
			console.warn('WARN: deployer not admin — Tx3 would fail; dry-run continues')
		}
	}

	// Live 7 libs must have code; old RewardLib must NOT be used for linking
	for (const [name, addr] of Object.entries(LIVE_LIBS)) {
		const sz = await codeSize(ethers.provider, addr)
		if (sz === 0) throw new Error(`Live lib missing code: ${name} ${addr}`)
		console.log(`liveLibOk ${name}`, addr, 'bytes', sz)
	}
	const oldRewardSz = await codeSize(ethers.provider, OLD_REWARD_LIB)
	console.log('oldRewardLibStillOnChain', OLD_REWARD_LIB, 'bytes', oldRewardSz, '(FORBIDDEN for NEW impl link)')

	const feeData = await ethers.provider.getFeeData()
	if (process.env.GAS_CAP_WEI) {
		const cap = BigInt(process.env.GAS_CAP_WEI)
		const fee = feeData.maxFeePerGas ?? feeData.gasPrice
		if (fee && fee > cap) {
			throw new Error(`Fee ${fee} exceeds GAS_CAP_WEI ${cap}`)
		}
	}
	console.log('feeData', {
		gasPrice: feeData.gasPrice?.toString() ?? null,
		maxFeePerGas: feeData.maxFeePerGas?.toString() ?? null,
		maxPriorityFeePerGas: feeData.maxPriorityFeePerGas?.toString() ?? null,
	})

	// --- Artifact precheck (candidate build already compiled under hardhat 0.8.35/runs2) ---
	const RewardFactory = await ethers.getContractFactory('ValidatorDepositRedeemRewardLib')
	const rewardBytecode: string = RewardFactory.bytecode
	if (!rewardBytecode || rewardBytecode === '0x') {
		throw new Error('RewardLib creation bytecode empty — run npm run compile')
	}
	console.log('Tx1 creationBytecodeBytes', (rewardBytecode.length - 2) / 2)

	if (dry) {
		// Estimate deploy gas without sending
		try {
			const est1 = await ethers.provider.estimateGas({
				from: deployer.address,
				data: rewardBytecode,
			})
			console.log('Tx1 estimateGas', est1.toString())
		} catch (e: any) {
			console.warn('Tx1 estimateGas failed (non-fatal in dry-run):', e?.shortMessage || e?.message || e)
		}

		// Build linked factory with PLACEHOLDER new reward — dry-run uses a zero address
		// only for factory construction check; NEVER broadcast with zero / old lib.
		console.log('--- DRY-RUN STOP before Tx1 send ---')
		console.log('Plan:')
		console.log('  Tx1: RewardFactory.deploy() → NEW_REWARD_LIB')
		console.log('  Tx2: ValidatorDepositRedeem.deploy(StatsLib) with libraries:')
		console.log('       RewardLib = NEW_REWARD_LIB  (must ≠', OLD_REWARD_LIB, ')')
		for (const [k, v] of Object.entries(LIVE_LIBS)) {
			console.log(`       ${k} = ${v}`)
		}
		console.log('  Tx3: proxy.upgradeToAndCall(NEW_IMPL, 0x)  auth=admins(signer)')
		console.log('Rollback:', `upgradeToAndCall(${LIVE_IMPL}, 0x)`)
		console.log('EIP-170 reject if NEW_IMPL runtime >=', EIP170_MAX)

		const outDry = {
			stamp,
			mode: 'DRY_RUN',
			chainId: Number(net.chainId),
			proxy: PROXY,
			currentImpl: beforeImpl,
			liveImplBaseline: LIVE_IMPL,
			oldRewardLibForbidden: OLD_REWARD_LIB,
			liveLibs: LIVE_LIBS,
			candidateCompiler: {
				solc: '0.8.33',
				optimizerRuns: 0,
				viaIR: true,
				evmVersion: 'cancun',
				bytecodeHash: 'none',
				a2Status: 'OPEN_until_real_0.8.33_bytecode_match',
			},
			txOrder: ['Tx1_NEW_RewardLib', 'Tx2_NEW_impl_linked_NEW_RewardLib', 'Tx3_upgradeToAndCall'],
			newRewardLib: null,
			newImpl: null,
			upgradeTx: null,
			broadcast: false,
			enableBroadcastGate: 'ENABLE_BROADCAST=1',
			localCommit: '5bcaead004374de886ef512fba0090ec5820a3f1',
		}
		const outPath = path.join(
			process.cwd(),
			`deployments/conet-VDR-cl-no-principal-reserve-dryrun-${stamp}.json`,
		)
		fs.mkdirSync(path.dirname(outPath), { recursive: true })
		fs.writeFileSync(outPath, JSON.stringify(outDry, null, 2))
		console.log('wrote', outPath)
		console.log('OK dry-run pack complete — no transactions sent')
		return
	}

	// ========== BROADCAST PATH (ENABLE_BROADCAST=1 only) ==========
	console.log('BROADCAST: Tx1 deploy NEW RewardLib')
	const rewardLib = await RewardFactory.deploy()
	await rewardLib.waitForDeployment()
	const newRewardLib = await rewardLib.getAddress()
	if (newRewardLib.toLowerCase() === OLD_REWARD_LIB.toLowerCase()) {
		throw new Error('FATAL: NEW RewardLib address equals OLD — abort')
	}
	const newRewardSz = await codeSize(ethers.provider, newRewardLib)
	console.log('NEW_REWARD_LIB', newRewardLib, 'runtimeBytes', newRewardSz)

	const libraries = {
		ValidatorDepositRedeemRewardLib: newRewardLib,
		...LIVE_LIBS,
	}
	if (libraries.ValidatorDepositRedeemRewardLib.toLowerCase() === OLD_REWARD_LIB.toLowerCase()) {
		throw new Error('FATAL: refused link to OLD RewardLib')
	}

	console.log('BROADCAST: Tx2 deploy NEW impl')
	const statsLibAddr = LIVE_LIBS.ValidatorDepositRedeemStatsLib
	const ImplFactory = await ethers.getContractFactory('ValidatorDepositRedeem', { libraries })
	const impl = await ImplFactory.deploy(statsLibAddr)
	await impl.waitForDeployment()
	const newImpl = await impl.getAddress()
	const newImplSz = await codeSize(ethers.provider, newImpl)
	console.log('NEW_IMPL', newImpl, 'runtimeBytes', newImplSz)
	if (newImplSz >= EIP170_MAX) {
		throw new Error(`EIP-170 refuse: NEW_IMPL runtime ${newImplSz} >= ${EIP170_MAX}`)
	}
	if (newImplSz === 0) throw new Error('NEW_IMPL has empty code')

	console.log('BROADCAST: Tx3 upgradeToAndCall')
	const proxy = await ethers.getContractAt(
		['function upgradeToAndCall(address,bytes)'],
		PROXY,
		deployer,
	)
	const upgradeTx = await proxy.upgradeToAndCall!(newImpl, '0x')
	console.log('upgrade tx', upgradeTx.hash)
	const upgradeRc = await upgradeTx.wait()
	if (upgradeRc?.status !== 1) throw new Error('upgradeToAndCall failed')

	const afterSlot = await ethers.provider.getStorage(PROXY, EIP1967_IMPL_SLOT)
	const afterImpl = ethers.getAddress('0x' + afterSlot.slice(-40))
	console.log('verifiedImpl', afterImpl)
	if (afterImpl.toLowerCase() !== newImpl.toLowerCase()) {
		throw new Error(`post-upgrade impl mismatch: ${afterImpl} vs ${newImpl}`)
	}

	const outPath = path.join(
		process.cwd(),
		`deployments/conet-VDR-cl-no-principal-reserve-broadcast-${stamp}.json`,
	)
	fs.writeFileSync(
		outPath,
		JSON.stringify(
			{
				stamp,
				mode: 'BROADCAST',
				chainId: Number(net.chainId),
				proxy: PROXY,
				previousImplementation: beforeImpl,
				newRewardLib,
				newRewardLibRuntimeBytes: newRewardSz,
				implementation: afterImpl,
				newImplRuntimeBytes: newImplSz,
				libraries,
				upgradeTx: upgradeTx.hash,
				rollbackImpl: LIVE_IMPL,
			},
			null,
			2,
		),
	)
	console.log('wrote', outPath)
}

main().catch((e) => {
	console.error(e)
	process.exit(1)
})
